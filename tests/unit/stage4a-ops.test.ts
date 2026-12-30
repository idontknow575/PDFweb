import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  convertPagesToMarkdown,
  extractPageStructure,
  type PageTextInput,
} from '../../src/lib/pdf-to-markdown';
import { buildSearchableOcrPdf } from '../../src/lib/ocr-ops';
import { diffTextLines } from '../../src/lib/text-diff';
import {
  applyEditsToPdf,
  buildRedactedPdf,
  inspectRedactionHiddenRisks,
} from '../../src/lib/stage4-ops';
import {
  generateTestFixtures,
  NOTO_FONT_PATH,
  type GeneratedFixtures,
} from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;
let notoFontBytes: Uint8Array;

async function openWithPdfjs(bytes: Uint8Array) {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await loadingTask.promise;
  return { doc, destroy: () => loadingTask.destroy() };
}

async function extractPageInputs(bytes: Uint8Array): Promise<PageTextInput[]> {
  const { doc, destroy } = await openWithPdfjs(bytes);
  try {
    const pages: PageTextInput[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      pages.push(await extractPageStructure(page, p));
    }
    return pages;
  } finally {
    await destroy();
  }
}

beforeAll(async () => {
  fixtures = await generateTestFixtures();
  notoFontBytes = new Uint8Array(fs.readFileSync(NOTO_FONT_PATH));
});

describe('階段 4A 核心運算單元測試（Markdown / 比較 / 編輯 / 標記密文）', () => {
  it('PDF 轉 Markdown：正確推斷標題、項目符號、編號清單與簡易表格', async () => {
    const bytes = new Uint8Array(fs.readFileSync(fixtures.structuredMarkdown));
    const pageInputs = await extractPageInputs(bytes);
    const result = convertPagesToMarkdown(pageInputs);

    expect(result.likelyScanned).toBe(false);
    expect(result.markdown).toContain('# 年度專案執行報告');
    expect(result.markdown).toContain('## 核心交付項目');
    expect(result.markdown).toContain('- 瀏覽器本機處理引擎');
    expect(result.markdown).toContain('1. 完成自動化單元與端到端測試');
    expect(result.markdown).toContain('| 階段 | 目前狀態 | 功能說明 |');
    expect(result.markdown).toContain('| --- | --- | --- |');
    expect(result.markdown).toContain('| 階段三 | 已完成 | 加密解鎖修復壓縮 |');
  });

  it('PDF 轉 Markdown：4 欄有框線進度表（含格內多行與垂直置中）維持正確 4 欄列對應不拆散', async () => {
    const bytes = new Uint8Array(fs.readFileSync(fixtures.borderedScheduleTable));
    const pageInputs = await extractPageInputs(bytes);
    expect((pageInputs[0].segments ?? []).length).toBeGreaterThanOrEqual(8);

    const result = convertPagesToMarkdown(pageInputs);
    expect(result.detectedTables).toBe(1);

    const lines = result.markdown.split('\n');
    const titleIdx = lines.findIndex((l) => l.includes('115學年度課程進度表'));
    const headerIdx = lines.findIndex((l) => l === '| 週次 | 日期 | 授課內容 | 教授老師 |');
    const row1Idx = lines.findIndex((l) => l.startsWith('| 第1週 | 09/08 |'));
    const row2Idx = lines.findIndex((l) => l.startsWith('| 第2週 | 09/15 |'));
    const row3Idx = lines.findIndex((l) => l.startsWith('| 第3週 | 09/22 |'));
    const noteIdx = lines.findIndex((l) => l.includes('上課地點為工程館三樓視聽教室'));

    expect(titleIdx).toBeGreaterThanOrEqual(0);
    expect(headerIdx).toBeGreaterThan(titleIdx);
    expect(row1Idx).toBe(headerIdx + 2);
    expect(row2Idx).toBe(row1Idx + 1);
    expect(row3Idx).toBe(row2Idx + 1);
    expect(noteIdx).toBeGreaterThan(row3Idx);

    // 確認同一列中的多行授課內容與多行教授老師留在各自儲存格內以 <br> 連接，沒有拆散成獨立段落
    expect(lines[row1Idx]).toBe(
      '| 第1週 | 09/08 | 課程導論與環境建置<br>瀏覽器端架構概覽<br>期中專題分組說明 | 王小明教授<br>李大華助教 |',
    );
    expect(lines[row2Idx]).toBe(
      '| 第2週 | 09/15 | PDF物件結構解析<br>表格框線座標演算法<br>實作演練與討論 | 陳美玲教授<br>張志強講師 |',
    );
    expect(lines[row3Idx]).toBe(
      '| 第3週 | 09/22 | 離線快取與安全性設計<br>CSP標頭驗證實務 | 王小明教授 |',
    );
  });

  it('OCR 雙層可搜尋 PDF：嵌入底層影像與透明繁中／英文文字層，重新開啟後可抽取完整文字', async () => {
    const srcBytes = new Uint8Array(fs.readFileSync(fixtures.ocrScanSample));
    const sampleJpg = new Uint8Array(fs.readFileSync(fixtures.whiteBgSignatureJpg));

    // 先確認原始掃描檔沒有文字層
    const { doc: origDoc, destroy: destroyOrig } = await openWithPdfjs(srcBytes);
    try {
      const origText = (await (await origDoc.getPage(1)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .trim();
      expect(origText).toBe('');
    } finally {
      await destroyOrig();
    }

    const ocrResult = await buildSearchableOcrPdf(
      { name: 'ocr-scan-sample.pdf', bytes: srcBytes },
      [
        {
          pageNumber: 1,
          imageBytes: sampleJpg,
          mimeType: 'image/jpeg',
          visualWidthPt: 595,
          visualHeightPt: 842,
          lines: [
            { text: '紙墨繁體中文辨識結果', x0Ratio: 0.1, y0Ratio: 0.15, x1Ratio: 0.6, y1Ratio: 0.2 },
            { text: 'ZHIMO PDF OCR 2026', x0Ratio: 0.1, y0Ratio: 0.25, x1Ratio: 0.65, y1Ratio: 0.3 },
          ],
        },
      ],
      { fontBytes: notoFontBytes },
    );

    expect(ocrResult.ocrPagesCount).toBe(1);
    expect(ocrResult.recognizedLineCount).toBe(2);

    const { doc: outDoc, destroy: destroyOut } = await openWithPdfjs(ocrResult.bytes);
    try {
      const extracted = (await (await outDoc.getPage(1)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .replace(/\s+/g, '');
      expect(extracted).toContain('紙墨繁體中文辨識結果');
      expect(extracted).toContain('ZHIMOPDFOCR2026');
    } finally {
      await destroyOut();
    }
  });

  it('PDF 轉 Markdown：純圖片掃描檔可正確偵測 likelyScanned=true', async () => {
    const bytes = new Uint8Array(fs.readFileSync(fixtures.scannedOnly));
    const pageInputs = await extractPageInputs(bytes);
    const result = convertPagesToMarkdown(pageInputs);

    expect(result.likelyScanned).toBe(true);
    expect(result.totalChars).toBe(0);
  });

  it('PDF 轉 Markdown：基本雙欄版面依先左欄後右欄整理閱讀順序', () => {
    const pageInput: PageTextInput = {
      pageNumber: 1,
      width: 600,
      height: 800,
      items: [
        // 故意交錯塞入左欄與右欄文字
        { str: '左欄第一行內容', x: 50, y: 120, width: 180, height: 12, fontSize: 12 },
        { str: '右欄第一行內容', x: 330, y: 120, width: 180, height: 12, fontSize: 12 },
        { str: '左欄第二行內容', x: 50, y: 140, width: 180, height: 12, fontSize: 12 },
        { str: '右欄第二行內容', x: 330, y: 140, width: 180, height: 12, fontSize: 12 },
        { str: '左欄第三行內容', x: 50, y: 160, width: 180, height: 12, fontSize: 12 },
        { str: '右欄第三行內容', x: 330, y: 160, width: 180, height: 12, fontSize: 12 },
      ],
    };
    const res = convertPagesToMarkdown([pageInput]);
    const idxLeft3 = res.markdown.indexOf('左欄第三行內容');
    const idxRight1 = res.markdown.indexOf('右欄第一行內容');
    expect(idxLeft3).toBeGreaterThan(-1);
    expect(idxRight1).toBeGreaterThan(idxLeft3);
  });

  it('文字差異比對：正確標出新增、刪除與未變動行', () => {
    const res = diffTextLines(
      '第一行\n付款期限：三十日內\n附則不變',
      '第一行\n付款期限：十五日內\n新增違約金條款\n附則不變',
    );
    expect(res.hasChanges).toBe(true);
    expect(res.addedCount).toBe(2);
    expect(res.removedCount).toBe(1);
    expect(res.unchangedCount).toBe(2);
    expect(res.ops.some((o) => o.type === 'delete' && o.text.includes('三十日內'))).toBe(true);
    expect(res.ops.some((o) => o.type === 'insert' && o.text.includes('十五日內'))).toBe(true);
    expect(res.ops.some((o) => o.type === 'insert' && o.text.includes('新增違約金條款'))).toBe(true);

    const same = diffTextLines('完全相同\n第二行', '完全相同\n第二行');
    expect(same.hasChanges).toBe(false);
  });

  it('編輯 PDF：在 0°/90°/180°/270° 旋轉頁疊加繁中文字、圖片、圖形與螢光標記且不破壞原頁方向', async () => {
    const srcBytes = new Uint8Array(fs.readFileSync(fixtures.rotatedPages));
    const logoBytes = new Uint8Array(fs.readFileSync(fixtures.watermarkLogo));

    const result = await applyEditsToPdf(
      { name: 'rotated-pages.pdf', bytes: srcBytes },
      [
        {
          id: 't1',
          kind: 'text',
          pageNumber: 2, // 90° rotated
          xRatio: 0.15,
          yRatio: 0.2,
          widthRatio: 0.4,
          heightRatio: 0.08,
          text: '旋轉九十度繁中審核',
          fontSize: 16,
          colorHex: '#b93125',
          characterSpacing: 1.2,
        },
        {
          id: 't2',
          kind: 'text',
          pageNumber: 4, // 270° rotated
          xRatio: 0.2,
          yRatio: 0.3,
          widthRatio: 0.4,
          heightRatio: 0.08,
          text: '旋轉二七零度備註',
          fontSize: 14,
          colorHex: '#164b9a',
        },
        {
          id: 'img1',
          kind: 'image',
          pageNumber: 3, // 180° rotated
          xRatio: 0.2,
          yRatio: 0.2,
          widthRatio: 0.25,
          heightRatio: 0.15,
          assetId: 'logo-1',
        },
        {
          id: 'rect1',
          kind: 'rect',
          pageNumber: 1,
          xRatio: 0.1,
          yRatio: 0.1,
          widthRatio: 0.3,
          heightRatio: 0.15,
          colorHex: '#1c7c54',
          strokeWidth: 2,
          opacity: 1,
        },
        {
          id: 'hl1',
          kind: 'highlight',
          pageNumber: 2,
          xRatio: 0.12,
          yRatio: 0.18,
          widthRatio: 0.45,
          heightRatio: 0.06,
          colorHex: '#facc15',
          strokeWidth: 1,
          opacity: 0.35,
        },
        {
          id: 'line1',
          kind: 'line',
          pageNumber: 4,
          xRatio: 0.1,
          yRatio: 0.5,
          widthRatio: 0.5,
          heightRatio: 0.02,
          colorHex: '#14191f',
          strokeWidth: 2,
          opacity: 1,
        },
      ],
      [{ id: 'logo-1', bytes: logoBytes, mimeType: 'image/png' }],
      { fontBytes: notoFontBytes },
    );

    expect(result.appliedCount).toBe(6);
    expect(result.pageCount).toBe(4);

    const reloaded = await PDFDocument.load(result.bytes);
    expect(reloaded.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 180, 270]);

    // 確認第 3 頁有嵌入圖片 XObject
    const p3Res = reloaded.getPage(2).node.Resources();
    const xObj = p3Res?.lookup(PDFName.of('XObject'));
    expect(xObj).toBeDefined();

    // 確認繁中文字可被 pdfjs 正確抽取無缺字
    const { doc, destroy } = await openWithPdfjs(result.bytes);
    try {
      const p2Text = (await (await doc.getPage(2)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .replace(/\s+/g, '');
      const p4Text = (await (await doc.getPage(4)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .replace(/\s+/g, '');
      expect(p2Text).toContain('旋轉九十度繁中審核');
      expect(p4Text).toContain('旋轉二七零度備註');
    } finally {
      await destroy();
    }
  });

  it('標記密文（真・去識別化）：被遮蔽頁完全無法抽取原機密文字，且中繼資料、附件、書籤與註解全部清除', async () => {
    const srcBytes = new Uint8Array(fs.readFileSync(fixtures.sensitiveRedact));
    const sampleRasterJpg = new Uint8Array(fs.readFileSync(fixtures.whiteBgSignatureJpg));

    // 先確認原檔確實含有機密文字、中繼資料、附件、書籤與註解
    const { doc: origDoc, destroy: destroyOrig } = await openWithPdfjs(srcBytes);
    try {
      const origP1Text = (await (await origDoc.getPage(1)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('');
      expect(origP1Text).toContain('A123456789');
      expect(await origDoc.getOutline()).not.toBeNull();
      expect(await origDoc.getAttachments()).not.toBeNull();
      expect((await (await origDoc.getPage(1)).getAnnotations()).length).toBeGreaterThan(0);
      expect((await (await origDoc.getPage(2)).getAnnotations()).length).toBeGreaterThan(0);
    } finally {
      await destroyOrig();
    }

    // 執行去識別化重建（第 1 頁以影像重建，第 2 頁僅保留內容但清除註解與殘留容器）
    const redacted = await buildRedactedPdf({ name: 'sensitive-redact.pdf', bytes: srcBytes }, [
      {
        pageNumber: 1,
        imageBytes: sampleRasterJpg,
        mimeType: 'image/jpeg',
        visualWidthPt: 595,
        visualHeightPt: 842,
      },
    ]);

    expect(redacted.pageCount).toBe(2);
    expect(redacted.rasterizedPagesCount).toBe(1);

    // 1. 檢查原始位元組完全不含機密字串
    const rawLatin1 = Buffer.from(redacted.bytes).toString('latin1');
    expect(rawLatin1).not.toContain('A123456789');
    expect(rawLatin1).not.toContain('SECRET_ATTACHMENT_TOKEN');
    expect(rawLatin1).not.toContain('SECRET_ANNOTATION_NOTE');
    expect(rawLatin1).not.toContain('SecretCreatorTool');
    expect(rawLatin1).not.toContain('SecretProducerEngine');

    // 2. 用 @cantoo/pdf-lib 確認 Info 中繼資料完全空白
    const cleanPdfLib = await PDFDocument.load(redacted.bytes, { updateMetadata: false });
    expect(cleanPdfLib.getTitle() ?? '').toBe('');
    expect(cleanPdfLib.getAuthor() ?? '').toBe('');
    expect(cleanPdfLib.getSubject() ?? '').toBe('');
    expect(cleanPdfLib.getKeywords() ?? '').toBe('');
    expect(cleanPdfLib.getCreator() ?? '').toBe('');
    expect(cleanPdfLib.getProducer() ?? '').toBe('');

    // 3. 用 pdfjs-dist 強制驗證：第 1 頁無可抽取文字、無書籤、無附件、兩頁皆無註解
    const { doc: cleanDoc, destroy: destroyClean } = await openWithPdfjs(redacted.bytes);
    try {
      const p1Text = (await (await cleanDoc.getPage(1)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .trim();
      expect(p1Text).toBe('');
      expect(p1Text).not.toContain('A123456789');
      expect(p1Text).not.toContain('機密資料');

      // 第 2 頁未標記密文，一般公告文字保留但註解已清除
      const p2Text = (await (await cleanDoc.getPage(2)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .replace(/\s+/g, '');
      expect(p2Text).toContain('第二頁一般公告內容');

      expect(await cleanDoc.getOutline()).toBeNull();
      expect(await cleanDoc.getAttachments()).toBeNull();
      expect(await (await cleanDoc.getPage(1)).getAnnotations()).toEqual([]);
      expect(await (await cleanDoc.getPage(2)).getAnnotations()).toEqual([]);
    } finally {
      await destroyClean();
    }
  });

  it('標記密文風險檢查與殘留清除：偵測 CropBox < MediaBox 與清除未標記頁 /Thumb 與 /AA', async () => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([595, 842]);
    p1.drawText('PAGE1-NORMAL', { x: 40, y: 760, size: 12 });

    const p2 = doc.addPage([595, 842]);
    p2.drawText('VISIBLE-CENTER', { x: 200, y: 400, size: 12 });
    p2.drawText('HIDDEN-OUTSIDE-CROPBOX', { x: 10, y: 10, size: 12 });
    // 縮小第 2 頁 CropBox（模擬曾用裁剪頁面隱藏邊緣內容）
    p2.setCropBox(100, 100, 395, 642);
    // 在第 2 頁模擬放入 /Thumb 與 /AA 殘留鍵
    p2.node.set(PDFName.of('Thumb'), doc.context.obj({ Dummy: 'thumb' }));
    p2.node.set(PDFName.of('AA'), doc.context.obj({ Dummy: 'aa' }));

    const bytes = await doc.save();

    const risks = await inspectRedactionHiddenRisks({ name: 'cropped.pdf', bytes });
    expect(risks.hasOptionalContentLayers).toBe(false);
    expect(risks.croppedPageNumbers).toEqual([2]);
    expect(risks.pagesRequiringRasterization).toEqual([2]);

    // 即使只把第 1 頁以影像傳入 buildRedactedPdf，未標記的第 2 頁也必須清光 /Thumb 與 /AA
    const sampleRasterJpg = new Uint8Array(fs.readFileSync(fixtures.whiteBgSignatureJpg));
    const cleaned = await buildRedactedPdf({ name: 'cropped.pdf', bytes }, [
      {
        pageNumber: 1,
        imageBytes: sampleRasterJpg,
        mimeType: 'image/jpeg',
        visualWidthPt: 595,
        visualHeightPt: 842,
      },
    ]);

    const reloaded = await PDFDocument.load(cleaned.bytes, { updateMetadata: false });
    const cleanP2 = reloaded.getPage(1);
    expect(cleanP2.node.has(PDFName.of('Thumb'))).toBe(false);
    expect(cleanP2.node.has(PDFName.of('AA'))).toBe(false);
  });
});
