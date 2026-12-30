import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  addPageNumbers,
  addWatermark,
  cropPdf,
  organizePdf,
  rotatePdf,
  splitPdf,
} from '../../src/lib/page-ops';
import { parsePageRange, parseSplitGroups } from '../../src/lib/page-ranges';
import {
  NOTO_FONT_PATH,
  generateTestFixtures,
  type GeneratedFixtures,
} from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;
let notoFontBytes: Uint8Array;

beforeAll(async () => {
  fixtures = await generateTestFixtures();
  notoFontBytes = new Uint8Array(fs.readFileSync(NOTO_FONT_PATH));
});

async function inspectPdf(bytes: Uint8Array): Promise<Array<{ text: string; rotate: number }>> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const pdf = await loadingTask.promise;
  try {
    const out: Array<{ text: string; rotate: number }> = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join('')
        .replace(/\s+/g, '');
      out.push({
        text,
        rotate: ((page.rotate % 360) + 360) % 360,
      });
    }
    return out;
  } finally {
    await loadingTask.destroy();
  }
}

describe('階段 1：頁面操作引擎測試', () => {
  it('頁碼範圍解析器支援合法範圍並阻擋無效輸入', () => {
    expect(parsePageRange('1-3, 5', 6)).toEqual([1, 2, 3, 5]);
    expect(parseSplitGroups('1-2, 3-4', 4, true)).toEqual([
      { label: '1-2', pages: [1, 2] },
      { label: '3-4', pages: [3, 4] },
    ]);
    expect(() => parsePageRange('1-9', 4)).toThrow(/超出/);
    expect(() => parsePageRange('4-2', 5)).toThrow(/大於/);
  });

  it('拆分 PDF：多組範圍打包為 ZIP，且每份 PDF 均可重新開啟並保留內容與旋轉', async () => {
    const rotatedBytes = new Uint8Array(fs.readFileSync(fixtures.rotatedPages));
    const groups = parseSplitGroups('1-2, 3-4', 4, true);
    const res = await splitPdf({ name: '旋轉測試.pdf', bytes: rotatedBytes }, groups);

    expect(res.isZip).toBe(true);
    expect(res.zipBytes).toBeTruthy();
    expect(res.files).toHaveLength(2);
    expect(res.suggestedFileName).toBe('旋轉測試_拆分.zip');

    const entries = unzipSync(res.zipBytes!);
    const entryNames = Object.keys(entries);
    expect(entryNames).toHaveLength(2);

    const firstPdf = await inspectPdf(entries[entryNames[0]]);
    expect(firstPdf).toHaveLength(2);
    expect(firstPdf[0]).toMatchObject({ rotate: 0 });
    expect(firstPdf[1]).toMatchObject({ rotate: 90 });

    const secondPdf = await inspectPdf(entries[entryNames[1]]);
    expect(secondPdf).toHaveLength(2);
    expect(secondPdf[0]).toMatchObject({ rotate: 180 });
    expect(secondPdf[1]).toMatchObject({ rotate: 270 });
  });

  it('拆分 PDF：單組範圍直接輸出單一 PDF（不打包 ZIP）', async () => {
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const res = await splitPdf({ name: 'multipage.pdf', bytes: multiBytes }, [
      { label: '2-3', pages: [2, 3] },
    ]);

    expect(res.isZip).toBe(false);
    expect(res.zipBytes).toBeNull();
    const pages = await inspectPdf(res.files[0].bytes);
    expect(pages).toHaveLength(2);
    expect(pages[0].text).toContain('MULTIPAGE-PAGE-2');
    expect(pages[1].text).toContain('MULTIPAGE-PAGE-3');
  });

  it('整理頁面：支援排序、刪除與插入其他 PDF 頁面', async () => {
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const chineseBytes = new Uint8Array(fs.readFileSync(fixtures.chineseText));

    const res = await organizePdf(
      [
        { id: 'main', name: 'multipage.pdf', bytes: multiBytes },
        { id: 'ins', name: 'chinese-text.pdf', bytes: chineseBytes },
      ],
      [
        { sourceId: 'main', pageIndex: 2 }, // 原第 3 頁移到第 1 頁
        { sourceId: 'ins', pageIndex: 0 }, // 插入中文頁
        { sourceId: 'main', pageIndex: 0 }, // 原第 1 頁放最後（刪除原第 2 頁）
      ],
    );

    expect(res.pageCount).toBe(3);
    const pages = await inspectPdf(res.bytes);
    expect(pages).toHaveLength(3);
    expect(pages[0].text).toContain('MULTIPAGE-PAGE-3');
    expect(pages[1].text).toContain('紙墨PDF測試文件');
    expect(pages[2].text).toContain('MULTIPAGE-PAGE-1');
  });

  it('旋轉頁面：在原有旋轉角度上正確累加（單頁與多頁）', async () => {
    const rotatedBytes = new Uint8Array(fs.readFileSync(fixtures.rotatedPages));
    // 原角度：0, 90, 180, 270
    const res = await rotatePdf(
      { name: 'rotated-pages.pdf', bytes: rotatedBytes },
      { 0: 90, 1: 90, 3: 180 },
    );

    expect(res.pageCount).toBe(4);
    expect(res.rotatedCount).toBe(3);

    const doc = await PDFDocument.load(res.bytes);
    expect(doc.getPage(0).getRotation().angle).toBe(90);
    expect(doc.getPage(1).getRotation().angle).toBe(180);
    expect(doc.getPage(2).getRotation().angle).toBe(180);
    expect(doc.getPage(3).getRotation().angle).toBe(90);
  });

  it('裁剪頁面：正確縮小正常頁與旋轉頁的 CropBox，且拒絕過度裁剪', async () => {
    const rotatedBytes = new Uint8Array(fs.readFileSync(fixtures.rotatedPages));
    const res = await cropPdf(
      { name: 'rotated-pages.pdf', bytes: rotatedBytes },
      { top: 10, right: 5, bottom: 20, left: 15, unit: 'percent', targetPages: 'all' },
    );

    expect(res.croppedCount).toBe(4);
    const doc = await PDFDocument.load(res.bytes);
    // 第 1 頁（0°）：原 595 x 842，左右裁 20% → 寬 476，上下裁 30% → 高 589.4
    const p0Crop = doc.getPage(0).getCropBox();
    expect(p0Crop.width).toBeCloseTo(595 * 0.8, 0);
    expect(p0Crop.height).toBeCloseTo(842 * 0.7, 0);
    // 第 2 頁（90°）：視覺寬為 842（左右裁 20% 落在未旋轉 height），視覺高為 595（上下裁 30% 落在未旋轉 width）
    const p1Crop = doc.getPage(1).getCropBox();
    expect(p1Crop.width).toBeCloseTo(595 * 0.7, 0);
    expect(p1Crop.height).toBeCloseTo(842 * 0.8, 0);

    // 過度裁剪應拋出白話錯誤
    await expect(
      cropPdf(
        { name: 'rotated-pages.pdf', bytes: rotatedBytes },
        { top: 10, right: 55, bottom: 10, left: 55, unit: 'percent', targetPages: 'all' },
      ),
    ).rejects.toThrow(/可視寬度或高度過小/);
  });

  it('加上頁碼：支援繁體中文格式、起始編號與跳過首頁', async () => {
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const res = await addPageNumbers(
      { name: 'multipage.pdf', bytes: multiBytes },
      {
        position: 'bottom-center',
        format: '第 {n} / {total} 頁',
        startNumber: 5,
        fromPage: 2,
        fontSize: 12,
        marginPt: 28,
        fontBytes: notoFontBytes,
      },
    );

    expect(res.pageCount).toBe(3);
    expect(res.numberedCount).toBe(2);

    const pages = await inspectPdf(res.bytes);
    expect(pages[0].text).not.toContain('第5/6頁');
    expect(pages[1].text).toContain('第5/6頁');
    expect(pages[2].text).toContain('第6/6頁');

    // 純數字格式不需載入中文字型也能正常執行
    const asciiRes = await addPageNumbers(
      { name: 'multipage.pdf', bytes: multiBytes },
      {
        position: 'top-right',
        format: '{n} / {total}',
        startNumber: 1,
        fromPage: 1,
        fontSize: 11,
        marginPt: 24,
      },
    );
    const asciiPages = await inspectPdf(asciiRes.bytes);
    expect(asciiPages[0].text).toContain('1/3');

    // 防呆驗證：起始編號 <= 0 或起始套用頁數 > 總頁數必須明確報錯阻擋
    await expect(
      addPageNumbers(
        { name: 'multipage.pdf', bytes: multiBytes },
        {
          position: 'bottom-center',
          format: '{n}',
          startNumber: 0,
          fromPage: 1,
          fontSize: 11,
          marginPt: 24,
        },
      ),
    ).rejects.toThrow(/1 以上/);

    await expect(
      addPageNumbers(
        { name: 'multipage.pdf', bytes: multiBytes },
        {
          position: 'bottom-center',
          format: '{n}',
          startNumber: -1,
          fromPage: 1,
          fontSize: 11,
          marginPt: 24,
        },
      ),
    ).rejects.toThrow(/1 以上/);

    await expect(
      addPageNumbers(
        { name: 'multipage.pdf', bytes: multiBytes },
        {
          position: 'bottom-center',
          format: '{n}',
          startNumber: 1,
          fromPage: 99,
          fontSize: 11,
          marginPt: 24,
        },
      ),
    ).rejects.toThrow(/只有 3 頁/);
  });

  it('加上浮水印：支援繁體中文文字浮水印與 PNG 圖片浮水印', async () => {
    const multiBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const textRes = await addWatermark(
      { name: 'multipage.pdf', bytes: multiBytes },
      {
        kind: 'text',
        text: '僅供內部審閱',
        fontSize: 40,
        colorHex: '#195d63',
        opacity: 0.3,
        angle: -35,
        layout: 'center',
        targetPages: 'all',
        fontBytes: notoFontBytes,
      },
    );

    expect(textRes.watermarkedCount).toBe(3);
    const textPages = await inspectPdf(textRes.bytes);
    for (const p of textPages) {
      expect(p.text).toContain('僅供內部審閱');
    }

    const logoBytes = new Uint8Array(fs.readFileSync(fixtures.watermarkLogo));
    const imgRes = await addWatermark(
      { name: 'multipage.pdf', bytes: multiBytes },
      {
        kind: 'image',
        imageBytes: logoBytes,
        mimeType: 'image/png',
        scalePercent: 35,
        opacity: 0.4,
        angle: 30,
        layout: 'tile',
        targetPages: [1, 3],
      },
    );

    expect(imgRes.watermarkedCount).toBe(2);
    const reloaded = await PDFDocument.load(imgRes.bytes);
    expect(reloaded.getPageCount()).toBe(3);
    expect(imgRes.bytes.byteLength).toBeGreaterThan(multiBytes.byteLength);
  });
});
