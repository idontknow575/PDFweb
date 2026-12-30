import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { mergePdfFiles } from '../../src/lib/merge-pdf';
import { hasPdfHeader, sanitizeOutputFilename } from '../../src/lib/pdf-validation';
import { PdfAppError } from '../../src/types/pdf';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;

beforeAll(async () => {
  fixtures = await generateTestFixtures();
});

async function extractPagesInfo(bytes: Uint8Array): Promise<Array<{ text: string; rotate: number }>> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const pdf = await loadingTask.promise;
  try {
    const pages: Array<{ text: string; rotate: number }> = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const text = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join('')
        .replace(/\s+/g, '');
      pages.push({
        text,
        rotate: ((page.rotate % 360) + 360) % 360,
      });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

describe('合併 PDF 引擎與錯誤處理', () => {
  it('能合併中文、多頁與旋轉頁 PDF，並保留所有頁面內容、順序與旋轉角度', async () => {
    const progressEvents: number[] = [];
    const result = await mergePdfFiles(
      [
        { name: '中文檔名測試.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.chineseFilename)) },
        { name: 'multipage.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.multipage)) },
        { name: 'rotated-pages.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.rotatedPages)) },
      ],
      {
        onProgress: (p) => progressEvents.push(p.percent),
      },
    );

    expect(result.sourceCount).toBe(3);
    expect(result.pageCount).toBe(8);
    expect(result.rotatedPageCount).toBe(3); // 90°, 180°, 270°
    expect(progressEvents[progressEvents.length - 1]).toBe(100);

    // 用 @cantoo/pdf-lib 重新開啟檢查
    const reopened = await PDFDocument.load(result.bytes);
    expect(reopened.getPageCount()).toBe(8);
    expect(reopened.getPage(4).getRotation().angle).toBe(0);
    expect(reopened.getPage(5).getRotation().angle).toBe(90);
    expect(reopened.getPage(6).getRotation().angle).toBe(180);
    expect(reopened.getPage(7).getRotation().angle).toBe(270);

    // 用 pdfjs-dist 重新開啟驗證內容與旋轉角度
    const pages = await extractPagesInfo(result.bytes);
    expect(pages).toHaveLength(8);
    expect(pages[0].text).toContain('中文檔名測試文件');
    expect(pages[1].text).toContain('MULTIPAGE-PAGE-1');
    expect(pages[2].text).toContain('MULTIPAGE-PAGE-2');
    expect(pages[3].text).toContain('MULTIPAGE-PAGE-3');
    expect(pages[4]).toMatchObject({ rotate: 0 });
    expect(pages[4].text).toContain('ROTATED-0');
    expect(pages[5]).toMatchObject({ rotate: 90 });
    expect(pages[5].text).toContain('ROTATED-90');
    expect(pages[6]).toMatchObject({ rotate: 180 });
    expect(pages[6].text).toContain('ROTATED-180');
    expect(pages[7]).toMatchObject({ rotate: 270 });
    expect(pages[7].text).toContain('ROTATED-270');
  });

  it('拒絕非 PDF 檔並回傳白話中文錯誤', async () => {
    const fakeBytes = new Uint8Array(fs.readFileSync(fixtures.notAPdf));
    expect(hasPdfHeader(fakeBytes)).toBe(false);

    await expect(
      mergePdfFiles([
        { name: 'chinese-text.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.chineseText)) },
        { name: 'not-a-pdf.pdf', bytes: fakeBytes },
      ]),
    ).rejects.toMatchObject({
      name: 'PdfAppError',
      code: 'NOT_A_PDF',
      fileName: 'not-a-pdf.pdf',
    });
  });

  it('拒絕損壞的 PDF 並回傳白話中文錯誤', async () => {
    await expect(
      mergePdfFiles([
        { name: 'chinese-text.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.chineseText)) },
        { name: 'corrupted.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.corrupted)) },
      ]),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof PdfAppError &&
        err.code === 'CORRUPTED_PDF' &&
        err.fileName === 'corrupted.pdf' &&
        err.suggestion.length > 0
      );
    });
  });

  it('拒絕加密 PDF 並告知需要解除密碼', async () => {
    await expect(
      mergePdfFiles([
        { name: 'chinese-text.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.chineseText)) },
        { name: 'encrypted.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.encrypted)) },
      ]),
    ).rejects.toMatchObject({
      name: 'PdfAppError',
      code: 'ENCRYPTED_PDF',
      fileName: 'encrypted.pdf',
    });
  });

  it('少於 2 個檔案時回傳 EMPTY_INPUT 錯誤', async () => {
    await expect(
      mergePdfFiles([
        { name: 'chinese-text.pdf', bytes: new Uint8Array(fs.readFileSync(fixtures.chineseText)) },
      ]),
    ).rejects.toMatchObject({
      code: 'EMPTY_INPUT',
    });
  });

  it('檔名正規化保留繁體中文並移除非法字元', () => {
    expect(sanitizeOutputFilename('2026年度報告_合併')).toBe('2026年度報告_合併.pdf');
    expect(sanitizeOutputFilename('合約:附件/版本?.pdf')).toBe('合約_附件_版本_.pdf');
    expect(sanitizeOutputFilename('   ')).toBe('合併結果.pdf');
  });
});
