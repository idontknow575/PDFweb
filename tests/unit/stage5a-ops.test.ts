import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import createQpdfModule from '@neslinesli93/qpdf-wasm';
import {
  expandPageNumberTemplate,
  formatGregorianDate,
  formatRocDate,
} from '../../src/lib/date-format';
import { addPageNumbers } from '../../src/lib/page-ops';
import { extractPageStructure, type PageTextInput } from '../../src/lib/pdf-to-markdown';
import {
  maskPiiValue,
  scanPagesForTaiwanPii,
  validateTaiwanNationalId,
} from '../../src/lib/pii-detector';
import { compressPdfToTargetSizeWithQpdf, type QpdfModuleInstance } from '../../src/lib/qpdf-ops';
import { signPdf } from '../../src/lib/stage2-ops';
import {
  generateTestFixtures,
  NOTO_FONT_PATH,
  type GeneratedFixtures,
} from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;
const QPDF_WASM_PATH = path.resolve(
  process.cwd(),
  'node_modules',
  '@neslinesli93',
  'qpdf-wasm',
  'dist',
  'qpdf.wasm',
);

let fixtures: GeneratedFixtures;
let notoFontBytes: Uint8Array;
let qpdfWasmBytes: Uint8Array;

function makeNodeQpdfFactory() {
  return async (): Promise<QpdfModuleInstance> => {
    return (await (
      createQpdfModule as unknown as (opts: {
        wasmBinary: Uint8Array;
        noInitialRun: boolean;
      }) => Promise<QpdfModuleInstance>
    )({
      wasmBinary: qpdfWasmBytes.slice(),
      noInitialRun: true,
    })) as QpdfModuleInstance;
  };
}

async function extractText(bytes: Uint8Array): Promise<string[]> {
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await task.promise;
  try {
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      out.push(
        tc.items
          .map((it) => ('str' in it ? it.str : ''))
          .join('')
          .replace(/\s+/g, ''),
      );
    }
    return out;
  } finally {
    await task.destroy();
  }
}

async function extractPages(bytes: Uint8Array): Promise<PageTextInput[]> {
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await task.promise;
  try {
    const out: PageTextInput[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      out.push(await extractPageStructure(page, p));
    }
    return out;
  } finally {
    await task.destroy();
  }
}

beforeAll(async () => {
  fixtures = await generateTestFixtures();
  notoFontBytes = new Uint8Array(fs.readFileSync(NOTO_FONT_PATH));
  qpdfWasmBytes = new Uint8Array(fs.readFileSync(QPDF_WASM_PATH));
});

describe('階段 5A 進階升級單元測試（目標壓縮 / 台灣個資偵測 / 民國年日期）', () => {
  it('台灣身分證字號官方檢查碼驗證：正確辨識有效字號並過濾無效檢查碼', () => {
    expect(validateTaiwanNationalId('A123456789')).toBe(true);
    expect(validateTaiwanNationalId('F123456784')).toBe(true);
    expect(validateTaiwanNationalId('a123456789')).toBe(true);
    expect(validateTaiwanNationalId('A123456780')).toBe(false);
    expect(validateTaiwanNationalId('B111111110')).toBe(false);
    expect(validateTaiwanNationalId('Z312345678')).toBe(false);
    expect(maskPiiValue('tw-id', 'A123456789')).toBe('A12****789');
    expect(maskPiiValue('tw-mobile', '0912-345-678')).toBe('0912-***-678');
  });

  it('個資掃描：抓出有效身分證與分散文字框手機號碼，過濾無效檢查碼，並偵測純掃描檔無文字層', async () => {
    const piiBytes = new Uint8Array(fs.readFileSync(fixtures.taiwanPiiSample));
    const scan = scanPagesForTaiwanPii(await extractPages(piiBytes));

    expect(scan.hasTextLayer).toBe(true);
    const previews = scan.matches.map((m) => m.maskedPreview);
    expect(previews).toContain('A12****789');
    expect(previews).toContain('F12****784');
    expect(previews).toContain('0912-***-678');
    expect(previews).toContain('0987-***-321');
    // 無效檢查碼 A123456780 必須被過濾掉，總共剛好 4 筆
    expect(scan.matches).toHaveLength(4);

    const scannedBytes = new Uint8Array(fs.readFileSync(fixtures.scannedOnly));
    const scannedResult = scanPagesForTaiwanPii(await extractPages(scannedBytes));
    expect(scannedResult.hasTextLayer).toBe(false);
    expect(scannedResult.matches).toHaveLength(0);
  });

  it('民國年日期格式模組：正確轉換西元／民國格式並展開頁碼模板，嵌入 PDF 無缺字', async () => {
    const fixedDate = new Date(2026, 11, 29); // 2026-12-29 => 民國 115 年 12 月 29 日
    expect(formatRocDate(fixedDate, 'long')).toBe('民國 115 年 12 月 29 日');
    expect(formatRocDate(fixedDate, 'short')).toBe('115/12/29');
    expect(formatGregorianDate(fixedDate, 'short')).toBe('2026/12/29');
    expect(
      expandPageNumberTemplate('第 {n} / {total} 頁 · {roc_date} ({date})', 2, 5, fixedDate),
    ).toBe('第 2 / 5 頁 · 民國 115 年 12 月 29 日 (2026/12/29)');

    // 驗證頁碼寫入 {roc_date} 與簽名附加民國年日期於旋轉頁皆完整無缺字
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const numbered = await addPageNumbers(
      { name: 'multipage.pdf', bytes: multiBytes },
      {
        position: 'bottom-center',
        format: '第 {n} / {total} 頁 · {roc_date}',
        startNumber: 1,
        fromPage: 1,
        fontSize: 10,
        marginPt: 24,
        fontBytes: notoFontBytes,
      },
    );
    const numTexts = await extractText(numbered.bytes);
    expect(numTexts[0]).toContain('民國');
    expect(numTexts[0]).toContain('年');

    const rotBytes = new Uint8Array(fs.readFileSync(fixtures.rotatedPages));
    const logoBytes = new Uint8Array(fs.readFileSync(fixtures.watermarkLogo));
    const signed = await signPdf(
      { name: 'rotated-pages.pdf', bytes: rotBytes },
      [{ id: 'sig-1', bytes: logoBytes, mimeType: 'image/png' }],
      [
        {
          assetId: 'sig-1',
          pageNumber: 2,
          xRatio: 0.4,
          yRatio: 0.5,
          widthRatio: 0.25,
          heightRatio: 0.12,
          dateText: '民國 115 年 12 月 29 日',
        },
      ],
      undefined,
      { fontBytes: notoFontBytes },
    );
    const signTexts = await extractText(signed.bytes);
    expect(signTexts[1]).toContain('民國115年12月29日');
  });

  it('指定目標大小壓縮：原檔小於目標直接回報，無法再壓小時誠實回報未達標', async () => {
    const factory = makeNodeQpdfFactory();
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));

    const underRes = await compressPdfToTargetSizeWithQpdf(
      factory,
      { name: 'multipage.pdf', bytes: multiBytes },
      2 * 1024 * 1024,
    );
    expect(underRes.alreadyUnderTarget).toBe(true);
    expect(underRes.reachedTarget).toBe(true);
    expect(underRes.roundsExecuted).toBe(0);

    const cnBytes = new Uint8Array(fs.readFileSync(fixtures.chineseText));
    const impossibleRes = await compressPdfToTargetSizeWithQpdf(
      factory,
      { name: 'chinese-text.pdf', bytes: cnBytes },
      12 * 1024, // 小於含中文字型 PDF 的物理下限
    );
    expect(impossibleRes.alreadyUnderTarget).toBe(false);
    expect(impossibleRes.reachedTarget).toBe(false);
    expect(impossibleRes.compressedBytes).toBeGreaterThan(12 * 1024);
  });

  it('個資偵測中英混排同一文字框：依字寬權重切分黑框精準涵蓋身分證字號不偏移', () => {
    // 19 個全形中文字 (19 * 1.0 = 19 em) + 10 個半形身分證 (10 * 0.55 = 5.5 em) + 29 個半形英文/空白 (4*0.3 + 25*0.55 = 14.95 em)
    const fontSize = 12;
    const prefixCjk = '聯絡人王小明教授職工編號與身分證字號：'; // 19 CJK
    const idStr = 'A123456789'; // 10 ASCII
    const suffixAscii = ' (ext. 12345, dept. HR-2026)'; // 28 chars (4 spaces + 24 ASCII)
    const fullStr = `${prefixCjk}${idStr}${suffixAscii}`;

    const actualPrefixW = 19 * fontSize * 1.0; // 228 pt
    const actualIdW = 10 * fontSize * 0.55; // 66 pt
    const actualSuffixW = (4 * 0.3 + 24 * 0.55) * fontSize; // 172.8 pt
    const totalW = actualPrefixW + actualIdW + actualSuffixW;
    const startX = 40;
    const pageW = 600;
    const pageH = 842;

    const res = scanPagesForTaiwanPii([
      {
        pageNumber: 1,
        width: pageW,
        height: pageH,
        items: [
          {
            str: fullStr,
            x: startX,
            y: 200,
            width: totalW,
            height: fontSize,
            fontSize,
          },
        ],
      },
    ]);

    expect(res.matches).toHaveLength(1);
    const box = res.matches[0];
    const boxX0 = box.xRatio * pageW;
    const boxX1 = (box.xRatio + box.widthRatio) * pageW;
    const realIdX0 = startX + actualPrefixW;
    const realIdX1 = realIdX0 + actualIdW;

    // 驗證黑框完整覆蓋實際身分證字號區間，且不會過度吃進左側中文字標籤
    expect(boxX0).toBeLessThanOrEqual(realIdX0);
    expect(boxX1).toBeGreaterThanOrEqual(realIdX1);
    expect(realIdX0 - boxX0).toBeLessThanOrEqual(fontSize * 0.6);
  });
});
