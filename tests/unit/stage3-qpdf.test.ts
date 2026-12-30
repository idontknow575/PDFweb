import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  compressPdfWithQpdf,
  encryptPdfWithQpdf,
  repairPdfWithQpdf,
  unlockPdfWithQpdf,
  type QpdfFactory,
  type QpdfModuleInstance,
} from '../../src/lib/qpdf-ops';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const require = createRequire(import.meta.url);
const createQpdfModule = require('@neslinesli93/qpdf-wasm') as (opts: {
  wasmBinary: Uint8Array;
  locateFile: () => string;
  noInitialRun: boolean;
}) => Promise<QpdfModuleInstance>;

const WASM_PATH = path.resolve(
  process.cwd(),
  'node_modules',
  '@neslinesli93',
  'qpdf-wasm',
  'dist',
  'qpdf.wasm',
);
const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;
let wasmBinary: Uint8Array;

const nodeQpdfFactory: QpdfFactory = async () =>
  createQpdfModule({
    wasmBinary: wasmBinary.slice(),
    locateFile: () => WASM_PATH,
    noInitialRun: true,
  });

beforeAll(async () => {
  fixtures = await generateTestFixtures();
  wasmBinary = new Uint8Array(fs.readFileSync(WASM_PATH));
});

async function extractText(bytes: Uint8Array, password?: string): Promise<string[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    password,
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const pdf = await loadingTask.promise;
  try {
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      out.push(
        tc.items
          .map((item) => ('str' in item ? item.str : ''))
          .join('')
          .replace(/\s+/g, ''),
      );
    }
    return out;
  } finally {
    await loadingTask.destroy();
  }
}

describe('階段 3：QPDF WASM 加密、解鎖、修復與壓縮測試', () => {
  it('AES-256 加密與解鎖：無密碼無法開啟、錯密碼報錯、正確密碼可完整還原', async () => {
    const srcBytes = new Uint8Array(fs.readFileSync(fixtures.chineseText));

    const encRes = await encryptPdfWithQpdf(
      nodeQpdfFactory,
      { name: 'chinese-text.pdf', bytes: srcBytes },
      {
        userPassword: 'Secret@2026',
        ownerPassword: 'Owner@2026',
        allowPrint: true,
        allowCopy: false,
        allowModify: false,
      },
    );

    expect(encRes.pageCount).toBe(1);
    // 無密碼開啟應失敗
    await expect(PDFDocument.load(encRes.bytes, { ignoreEncryption: false })).rejects.toThrow();
    await expect(extractText(encRes.bytes)).rejects.toThrow();

    // 以正確密碼透過 pdfjs 可開啟
    const encTexts = await extractText(encRes.bytes, 'Secret@2026');
    expect(encTexts[0]).toContain('紙墨PDF測試文件');

    // 錯誤密碼解鎖應回傳白話錯誤
    await expect(
      unlockPdfWithQpdf(nodeQpdfFactory, { name: 'enc.pdf', bytes: encRes.bytes }, 'WrongPass'),
    ).rejects.toThrow(/解鎖/);

    // 正確密碼解鎖還原為無密碼 PDF
    const decRes = await unlockPdfWithQpdf(
      nodeQpdfFactory,
      { name: 'enc.pdf', bytes: encRes.bytes },
      'Secret@2026',
    );
    expect(decRes.pageCount).toBe(1);

    const unlockedDoc = await PDFDocument.load(decRes.bytes, { ignoreEncryption: false });
    expect(unlockedDoc.isEncrypted).toBe(false);
    const unlockedTexts = await extractText(decRes.bytes);
    expect(unlockedTexts[0]).toContain('紙墨PDF測試文件');
  });

  it('解鎖 PDF：遇到未加密檔案會明確告知無須解鎖', async () => {
    const plainBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    await expect(
      unlockPdfWithQpdf(nodeQpdfFactory, { name: 'multipage.pdf', bytes: plainBytes }, '1234'),
    ).rejects.toThrow(/沒有設定密碼/);
  });

  it('修復 PDF：能成功修復輕微損毀 xref 檔，對嚴重損毀檔誠實報錯不輸出假檔', async () => {
    const repairableBytes = new Uint8Array(fs.readFileSync(fixtures.repairableXref));
    const fixed = await repairPdfWithQpdf(nodeQpdfFactory, {
      name: 'repairable-xref.pdf',
      bytes: repairableBytes,
    });

    expect(fixed.pageCount).toBe(1);
    const texts = await extractText(fixed.bytes);
    expect(texts[0]).toContain('可修復測試文件');

    const unrepairableBytes = new Uint8Array(fs.readFileSync(fixtures.unrepairable));
    await expect(
      repairPdfWithQpdf(nodeQpdfFactory, {
        name: 'unrepairable.pdf',
        bytes: unrepairableBytes,
      }),
    ).rejects.toThrow(/無法重建|無法修復/);
  });

  it('壓縮 PDF：普通模式可縮小一般檔案並保留文字，已最佳化檔案誠實保留原檔', async () => {
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const normalRes = await compressPdfWithQpdf(
      nodeQpdfFactory,
      { name: 'multipage.pdf', bytes: multiBytes },
      'normal',
    );

    expect(normalRes.wasReduced).toBe(true);
    expect(normalRes.compressedBytes).toBeLessThan(multiBytes.byteLength);
    const texts = await extractText(normalRes.bytes);
    expect(texts[0]).toContain('MULTIPAGE-PAGE-1');

    // 將已經由 QPDF 最佳壓縮過的檔案再次壓縮，應誠實回報未變小並保留原檔
    const secondPass = await compressPdfWithQpdf(
      nodeQpdfFactory,
      { name: 'already-compressed.pdf', bytes: normalRes.bytes },
      'normal',
    );
    expect(secondPass.wasReduced).toBe(false);
    expect(secondPass.compressedBytes).toBe(normalRes.bytes.byteLength);
  });
});
