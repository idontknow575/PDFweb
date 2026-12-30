import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  A4_PORTRAIT_PT,
  buildIdCopyPdf,
  buildNupPdf,
  buildPacketPdf,
  computeAspectFitRotatedPlacement,
  computeIdCopyLayout,
} from '../../src/lib/stage5b-ops';
import {
  generateTestFixtures,
  NOTO_FONT_PATH,
  type GeneratedFixtures,
} from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;
let notoFontBytes: Uint8Array;

async function inspectPdf(bytes: Uint8Array) {
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await task.promise;
  try {
    const pages: Array<{ width: number; height: number; text: string; opsCount: number }> = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const ops = await page.getOperatorList();
      pages.push({
        width: vp.width,
        height: vp.height,
        text: tc.items
          .map((it) => ('str' in it ? it.str : ''))
          .join('')
          .replace(/\s+/g, ''),
        opsCount: ops.fnArray.length,
      });
    }
    const meta = await doc.getMetadata();
    return { numPages: doc.numPages, pages, info: meta.info as Record<string, unknown> };
  } finally {
    await task.destroy();
  }
}

beforeAll(async () => {
  fixtures = await generateTestFixtures();
  notoFontBytes = new Uint8Array(fs.readFileSync(NOTO_FONT_PATH));
});

describe('階段 5B 生活辦件單元測試（證件影本 / 送件包整理 / 省紙排版）', () => {
  it('證件影本：向量模式單頁 A4、中文浮水印無缺字且已清除中繼資料', async () => {
    const frontBytes = new Uint8Array(fs.readFileSync(fixtures.idFrontImg));
    const backBytes = new Uint8Array(fs.readFileSync(fixtures.idBackImg));
    const layout = computeIdCopyLayout(1, true, true);
    expect(layout.frontBox).not.toBeNull();
    expect(layout.backBox).not.toBeNull();
    // 實體 1:1 比例接近標準證件 85.6 × 54 mm（約 242.6 × 153.1 pt）
    expect(layout.frontBox!.width).toBeCloseTo(242.65, 0);
    expect(layout.frontBox!.height).toBeCloseTo(153.07, 0);

    // 驗證自訂倍率 0.5x–1.8x（含超界夾限）正反兩面絕不重疊且不超出 A4 邊界
    for (const sf of [0.5, 1, 1.3, 1.65, 1.8, 3.0]) {
      const l = computeIdCopyLayout(sf, true, true);
      expect(l.frontBox).not.toBeNull();
      expect(l.backBox).not.toBeNull();
      const f = l.frontBox!;
      const b = l.backBox!;
      expect(f.x).toBeGreaterThanOrEqual(27.9);
      expect(f.x + f.width).toBeLessThanOrEqual(l.pageWidthPt - 27.9);
      expect(f.yTop).toBeGreaterThanOrEqual(27.9);
      expect(f.yTop + f.height).toBeLessThan(b.yTop);
      expect(b.yTop + b.height).toBeLessThanOrEqual(l.pageHeightPt - 27.9);
    }

    const res = await buildIdCopyPdf({
      front: { bytes: frontBytes, mimeType: 'image/png' },
      back: { bytes: backBytes, mimeType: 'image/png' },
      scaleFactor: 1,
      watermarkText: '僅供租屋簽約使用 民國 115 年 12 月 29 日',
      watermarkOpacity: 0.35,
      watermarkColorHex: '#4b5563',
      fontBytes: notoFontBytes,
    });

    expect(res.flattened).toBe(false);
    const info = await inspectPdf(res.bytes);
    expect(info.numPages).toBe(1);
    expect(info.pages[0].width).toBeCloseTo(A4_PORTRAIT_PT.w, 1);
    expect(info.pages[0].height).toBeCloseTo(A4_PORTRAIT_PT.h, 1);
    expect(info.pages[0].text).toContain('僅供租屋簽約使用');
    expect(info.pages[0].text).toContain('民國115年12月29日');

    const loaded = await PDFDocument.load(res.bytes, { updateMetadata: false });
    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getAuthor() ?? '').toBe('');
    expect(loaded.getCreator() ?? '').toBe('');
    expect(loaded.getProducer() ?? '').toBe('');
    expect(info.info.Title ?? '').toBe('');
    expect(info.info.Producer ?? '').toBe('');
  });

  it('證件影本：預設扁平化模式單頁 A4、無法抽取浮水印文字層且已清除中繼資料', async () => {
    const flatImg = new Uint8Array(fs.readFileSync(fixtures.idFrontImg));
    const res = await buildIdCopyPdf({
      flattenedPage: { bytes: flatImg, mimeType: 'image/png' },
      scaleFactor: 1.3,
      watermarkText: '僅供辦理門號使用',
      watermarkOpacity: 0.4,
      watermarkColorHex: '#b93125',
    });

    expect(res.flattened).toBe(true);
    const info = await inspectPdf(res.bytes);
    expect(info.numPages).toBe(1);
    expect(info.pages[0].width).toBeCloseTo(A4_PORTRAIT_PT.w, 1);
    expect(info.pages[0].height).toBeCloseTo(A4_PORTRAIT_PT.h, 1);
    expect(info.pages[0].text).toBe('');

    const loaded = await PDFDocument.load(res.bytes, { updateMetadata: false });
    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getProducer() ?? '').toBe('');
    expect(info.info.Title ?? '').toBe('');
    expect(info.info.Producer ?? '').toBe('');
  });

  it('送件包整理：混放 PDF 與圖片、排序旋轉刪除，統一 A4 與保留原尺寸皆正確', async () => {
    const mpBytes = new Uint8Array(fs.readFileSync(fixtures.multipage));
    const imgFront = new Uint8Array(fs.readFileSync(fixtures.idFrontImg));
    const imgJpg = new Uint8Array(fs.readFileSync(fixtures.whiteBgSignatureJpg));

    const plan = [
      { kind: 'image' as const, sourceId: 'img-1', extraRotation: 90 },
      { kind: 'pdf' as const, sourceId: 'pdf-1', pageIndex: 2, extraRotation: 0 },
      { kind: 'pdf' as const, sourceId: 'pdf-1', pageIndex: 0, extraRotation: 180 },
      { kind: 'image' as const, sourceId: 'img-2', extraRotation: 0 },
    ];

    const a4Out = await buildPacketPdf(
      [{ id: 'pdf-1', name: 'multipage.pdf', bytes: mpBytes }],
      [
        { id: 'img-1', name: 'id-front.png', bytes: imgFront, mimeType: 'image/png' },
        { id: 'img-2', name: 'sig.jpg', bytes: imgJpg, mimeType: 'image/jpeg' },
      ],
      plan,
      'a4',
    );

    expect(a4Out.pageCount).toBe(4);
    const a4Info = await inspectPdf(a4Out.bytes);
    expect(a4Info.numPages).toBe(4);
    for (const p of a4Info.pages) {
      expect(p.width).toBeCloseTo(A4_PORTRAIT_PT.w, 1);
      expect(p.height).toBeCloseTo(A4_PORTRAIT_PT.h, 1);
    }
    expect(a4Info.pages[1].text).toContain('MULTIPAGE-PAGE-3');
    expect(a4Info.pages[2].text).toContain('MULTIPAGE-PAGE-1');

    const origOut = await buildPacketPdf(
      [{ id: 'pdf-1', name: 'multipage.pdf', bytes: mpBytes }],
      [
        { id: 'img-1', name: 'id-front.png', bytes: imgFront, mimeType: 'image/png' },
        { id: 'img-2', name: 'sig.jpg', bytes: imgJpg, mimeType: 'image/jpeg' },
      ],
      plan,
      'original',
    );
    expect(origOut.pageCount).toBe(4);
    const origInfo = await inspectPdf(origOut.bytes);
    expect(origInfo.numPages).toBe(4);
    // img-1 (428×270) 旋轉 90° 後於原尺寸模式下寬小於高
    expect(origInfo.pages[0].height).toBeGreaterThan(origInfo.pages[0].width);
  });

  it('省紙排版：5 頁直橫混排做 2 合 1（3 張橫向 A4）與 4 合 1（2 張直向 A4），等比不變形且含邊框', async () => {
    const mixedBytes = new Uint8Array(fs.readFileSync(fixtures.mixed5Pages));

    const res2 = await buildNupPdf(
      { name: 'mixed-5pages.pdf', bytes: mixedBytes },
      {
        perSheet: 2,
        paperSize: 'a4',
        orientation: 'auto',
        margin: 'small',
        drawBorder: true,
      },
    );
    expect(res2.sourcePageCount).toBe(5);
    expect(res2.outputSheetCount).toBe(3);
    const info2 = await inspectPdf(res2.bytes);
    expect(info2.numPages).toBe(3);
    // 2 合 1 直式原稿自動橫向 A4
    expect(info2.pages[0].width).toBeCloseTo(A4_PORTRAIT_PT.h, 1);
    expect(info2.pages[0].height).toBeCloseTo(A4_PORTRAIT_PT.w, 1);
    const joined2 = info2.pages.map((p) => p.text).join('|');
    for (const lbl of [
      'MIXED-P1-PORTRAIT',
      'MIXED-P2-PORTRAIT',
      'MIXED-P3-LANDSCAPE',
      'MIXED-P4-ROT90',
      'MIXED-P5-PORTRAIT',
    ]) {
      expect(joined2).toContain(lbl);
    }

    // 確認加上邊框確實繪製額外邊框線段運算元
    const res2NoBorder = await buildNupPdf(
      { name: 'mixed-5pages.pdf', bytes: mixedBytes },
      {
        perSheet: 2,
        paperSize: 'a4',
        orientation: 'auto',
        margin: 'small',
        drawBorder: false,
      },
    );
    const info2NoBorder = await inspectPdf(res2NoBorder.bytes);
    expect(info2.pages[0].opsCount).toBeGreaterThan(info2NoBorder.pages[0].opsCount);

    const res4 = await buildNupPdf(
      { name: 'mixed-5pages.pdf', bytes: mixedBytes },
      {
        perSheet: 4,
        paperSize: 'a4',
        orientation: 'auto',
        margin: 'small',
        drawBorder: true,
      },
    );
    expect(res4.sourcePageCount).toBe(5);
    expect(res4.outputSheetCount).toBe(2);
    const info4 = await inspectPdf(res4.bytes);
    expect(info4.numPages).toBe(2);
    // 4 合 1 直式原稿自動直向 A4
    expect(info4.pages[0].width).toBeCloseTo(A4_PORTRAIT_PT.w, 1);
    expect(info4.pages[0].height).toBeCloseTo(A4_PORTRAIT_PT.h, 1);
    const joined4 = info4.pages.map((p) => p.text).join('|');
    expect(joined4).toContain('MIXED-P1-PORTRAIT');
    expect(joined4).toContain('MIXED-P5-PORTRAIT');
  });

  it('等比縮放數學驗證：0°/90°/180°/270° 旋轉放入格子一律維持等比不拉伸', () => {
    const slot = { x: 20, y: 30, width: 200, height: 300 };
    for (const rot of [0, 90, 180, 270] as const) {
      const p = computeAspectFitRotatedPlacement(842, 595, rot, slot);
      expect(p.scale).toBeGreaterThan(0);
      expect(p.drawW / p.drawH).toBeCloseTo(842 / 595, 5);
    }
  });
});
