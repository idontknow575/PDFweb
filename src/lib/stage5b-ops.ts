import {
  PDFDocument,
  PDFName,
  StandardFonts,
  degrees,
  rgb,
  type PDFEmbeddedPage,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { PdfAppError } from '../types/pdf';
import { needsUnicodeFont } from './font-loader';
import { classifyPdfError, hasPdfHeader } from './pdf-validation';
import type { ProgressCallback } from './page-ops';

export const A4_PORTRAIT_PT = { w: 595.28, h: 841.89 } as const;
export const LETTER_PORTRAIT_PT = { w: 612, h: 792 } as const;
const MM_TO_PT = 72 / 25.4;

// 標準台灣身分證／健保卡實體尺寸（85.6 × 54 mm）
export const ID_CARD_MM = { w: 85.6, h: 54 } as const;
export const ID_CARD_PT = {
  w: ID_CARD_MM.w * MM_TO_PT, // ~242.65 pt
  h: ID_CARD_MM.h * MM_TO_PT, // ~153.07 pt
} as const;

function normalizeRotation(angle: number): 0 | 90 | 180 | 270 {
  const norm = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

function getEffectiveBox(page: PDFPage): { x: number; y: number; width: number; height: number } {
  const crop = page.getCropBox();
  if (crop && crop.width > 0 && crop.height > 0) return crop;
  return page.getMediaBox();
}

function parseHexColor(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
    };
  }
  return { r: 0.32, g: 0.36, b: 0.4 };
}

export interface RectSlot {
  x: number;
  y: number; // PDF bottom-left Y
  width: number;
  height: number;
}

/**
 * 將未旋轉原始尺寸 (rawW, rawH) 與總旋轉角 (0/90/180/270 CW) 等比置中放入目標矩形 slot，絕不拉伸變形
 */
export function computeAspectFitRotatedPlacement(
  rawW: number,
  rawH: number,
  totalRotation: 0 | 90 | 180 | 270,
  slot: RectSlot,
): { x: number; y: number; scale: number; drawW: number; drawH: number; rotateDeg: number } {
  const visW = totalRotation === 90 || totalRotation === 270 ? rawH : rawW;
  const visH = totalRotation === 90 || totalRotation === 270 ? rawW : rawH;
  const scale = Math.min(slot.width / Math.max(1, visW), slot.height / Math.max(1, visH));
  const drawVisW = visW * scale;
  const drawVisH = visH * scale;
  const vx = slot.x + (slot.width - drawVisW) / 2;
  const vy = slot.y + (slot.height - drawVisH) / 2;

  if (totalRotation === 90) {
    return {
      x: vx,
      y: vy + drawVisH,
      scale,
      drawW: rawW * scale,
      drawH: rawH * scale,
      rotateDeg: -90,
    };
  }
  if (totalRotation === 180) {
    return {
      x: vx + drawVisW,
      y: vy + drawVisH,
      scale,
      drawW: rawW * scale,
      drawH: rawH * scale,
      rotateDeg: 180,
    };
  }
  if (totalRotation === 270) {
    return {
      x: vx + drawVisW,
      y: vy,
      scale,
      drawW: rawW * scale,
      drawH: rawH * scale,
      rotateDeg: 90,
    };
  }
  return {
    x: vx,
    y: vy,
    scale,
    drawW: rawW * scale,
    drawH: rawH * scale,
    rotateDeg: 0,
  };
}

function drawEmbeddedPageInSlot(
  targetPage: PDFPage,
  embedded: PDFEmbeddedPage,
  totalRotation: 0 | 90 | 180 | 270,
  slot: RectSlot,
): void {
  const p = computeAspectFitRotatedPlacement(embedded.width, embedded.height, totalRotation, slot);
  targetPage.drawPage(embedded, {
    x: p.x,
    y: p.y,
    xScale: p.scale,
    yScale: p.scale,
    rotate: degrees(p.rotateDeg),
  });
}

function drawImageInSlot(
  targetPage: PDFPage,
  embeddedImg: PDFImage,
  extraRotation: 0 | 90 | 180 | 270,
  slot: RectSlot,
): void {
  const p = computeAspectFitRotatedPlacement(
    embeddedImg.width,
    embeddedImg.height,
    extraRotation,
    slot,
  );
  targetPage.drawImage(embeddedImg, {
    x: p.x,
    y: p.y,
    width: p.drawW,
    height: p.drawH,
    rotate: degrees(p.rotateDeg),
  });
}

// ==================================================
// 1. 證件影本（A4 標準實體大小 1:1 / 1.3x + 專用浮水印 + 預設扁平化防拆）
// ==================================================

export interface IdCopySlotBox {
  /** 視覺由上至下座標（pt，原點在 A4 左上角） */
  x: number;
  yTop: number;
  width: number;
  height: number;
}

export interface IdCopyLayout {
  pageWidthPt: number;
  pageHeightPt: number;
  frontBox: IdCopySlotBox | null;
  backBox: IdCopySlotBox | null;
}

export const ID_COPY_SCALE_MIN = 0.5;
export const ID_COPY_SCALE_MAX = 1.8;
const ID_COPY_PAGE_MARGIN_PT = 28;

export function clampIdCopyScale(scaleFactor: number): number {
  if (!Number.isFinite(scaleFactor)) return 1;
  return Math.max(ID_COPY_SCALE_MIN, Math.min(ID_COPY_SCALE_MAX, scaleFactor));
}

export function computeIdCopyWatermarkFontPt(scaleFactor: number): number {
  const s = clampIdCopyScale(scaleFactor);
  return Math.max(11, Math.min(22, Math.round(15 * Math.pow(s, 0.55))));
}

/**
 * 計算證件影本於 A4 直向頁面的標準比例排版位置（共用給 Canvas 預覽／扁平化與向量 PDF 輸出）
 * 支援 0.5x–1.8x 自訂倍率，並保證正反兩面絕不重疊且不超出 A4 邊界
 */
export function computeIdCopyLayout(
  scaleFactor: number,
  hasFront: boolean,
  hasBack: boolean,
): IdCopyLayout {
  const pageWidthPt = A4_PORTRAIT_PT.w;
  const pageHeightPt = A4_PORTRAIT_PT.h;
  const clamped = clampIdCopyScale(scaleFactor);
  const maxW = pageWidthPt - ID_COPY_PAGE_MARGIN_PT * 2;
  const maxH = pageHeightPt - ID_COPY_PAGE_MARGIN_PT * 2;

  const desiredW = ID_CARD_PT.w * clamped;
  const desiredH = ID_CARD_PT.h * clamped;

  if (hasFront && hasBack) {
    const gap = Math.max(24, Math.min(54, Math.round(44 * Math.min(1.15, clamped))));
    const fit = Math.min(1, maxW / desiredW, (maxH - gap) / (desiredH * 2));
    const cardW = desiredW * fit;
    const cardH = desiredH * fit;
    const x = (pageWidthPt - cardW) / 2;
    const totalH = cardH * 2 + gap;
    const topStart = (pageHeightPt - totalH) / 2;
    return {
      pageWidthPt,
      pageHeightPt,
      frontBox: { x, yTop: topStart, width: cardW, height: cardH },
      backBox: { x, yTop: topStart + cardH + gap, width: cardW, height: cardH },
    };
  }

  const fit = Math.min(1, maxW / desiredW, maxH / desiredH);
  const cardW = desiredW * fit;
  const cardH = desiredH * fit;
  const x = (pageWidthPt - cardW) / 2;
  const singleTop = (pageHeightPt - cardH) / 2;
  return {
    pageWidthPt,
    pageHeightPt,
    frontBox: hasFront ? { x, yTop: singleTop, width: cardW, height: cardH } : null,
    backBox: hasBack ? { x, yTop: singleTop, width: cardW, height: cardH } : null,
  };
}

export interface IdCopyImageInput {
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
}

export interface IdCopyPdfOptions {
  /** 若提供扁平化整頁 JPEG/PNG（220 DPI 已燒入證件與浮水印），直接建立無文字層與無中繼資料的單頁 A4 PDF */
  flattenedPage?: IdCopyImageInput;
  /** 非扁平化（向量文字浮水印）模式使用 */
  front?: IdCopyImageInput;
  back?: IdCopyImageInput;
  scaleFactor: number;
  watermarkText: string;
  watermarkOpacity: number; // 0.1..0.85
  watermarkColorHex: string;
  fontBytes?: Uint8Array;
}

export interface IdCopyPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  flattened: boolean;
}

export function idCopyNeedsUnicodeFont(options: IdCopyPdfOptions): boolean {
  if (options.flattenedPage) return false;
  return Boolean(options.watermarkText && needsUnicodeFont(options.watermarkText));
}

export async function buildIdCopyPdf(
  options: IdCopyPdfOptions,
  onProgress?: ProgressCallback,
): Promise<IdCopyPdfResult> {
  if (!options.flattenedPage && !options.front && !options.back) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未匯入證件圖片',
      message: '請至少匯入正面或反面其中一張證件圖片。',
      suggestion: '選擇 JPG、PNG 或 WebP 圖片後即可預覽與產生證件影本 PDF。',
    });
  }

  onProgress?.({ percent: 20, label: '正在建立乾淨的 A4 證件影本 PDF...' });
  // 關閉自動中繼資料，避免殘留 Creator / Producer / 日期等資訊
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([A4_PORTRAIT_PT.w, A4_PORTRAIT_PT.h]);

  if (options.flattenedPage) {
    const embedded =
      options.flattenedPage.mimeType === 'image/png'
        ? await doc.embedPng(options.flattenedPage.bytes)
        : await doc.embedJpg(options.flattenedPage.bytes);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: A4_PORTRAIT_PT.w,
      height: A4_PORTRAIT_PT.h,
    });
  } else {
    const layout = computeIdCopyLayout(
      options.scaleFactor,
      Boolean(options.front),
      Boolean(options.back),
    );

    const drawCard = async (imgInput: IdCopyImageInput | undefined, box: IdCopySlotBox | null) => {
      if (!imgInput || !box) return;
      const embedded =
        imgInput.mimeType === 'image/png'
          ? await doc.embedPng(imgInput.bytes)
          : await doc.embedJpg(imgInput.bytes);
      const slot: RectSlot = {
        x: box.x,
        y: layout.pageHeightPt - box.yTop - box.height,
        width: box.width,
        height: box.height,
      };
      drawImageInSlot(page, embedded, 0, slot);
    };

    await drawCard(options.front, layout.frontBox);
    await drawCard(options.back, layout.backBox);

    const wmText = options.watermarkText.trim();
    if (wmText) {
      let font: PDFFont;
      if (needsUnicodeFont(wmText)) {
        if (!options.fontBytes) {
          throw new PdfAppError({
            code: 'UNKNOWN_ERROR',
            title: '缺少中文字型資料',
            message: '浮水印文字包含繁體中文，但尚未載入思源黑體。',
            suggestion: '請重新整理頁面後再試一次。',
          });
        }
        doc.registerFontkit(fontkit);
        font = await doc.embedFont(options.fontBytes, { subset: true });
      } else {
        font = await doc.embedFont(StandardFonts.Helvetica);
      }

      const color = parseHexColor(options.watermarkColorHex);
      const opacity = Math.max(0.1, Math.min(0.85, options.watermarkOpacity));
      const fontSize = computeIdCopyWatermarkFontPt(options.scaleFactor);
      const textWidth = font.widthOfTextAtSize(wmText, fontSize);

      // 斜向覆蓋每張證件邊緣與周圍區域，避免輕易被裁切
      const cardBoxes = [layout.frontBox, layout.backBox].filter((b): b is IdCopySlotBox =>
        Boolean(b),
      );
      for (const box of cardBoxes) {
        const cx = box.x + box.width / 2;
        const cyPdf = layout.pageHeightPt - (box.yTop + box.height / 2);
        const offsets = [
          { dx: -box.width * 0.22, dy: box.height * 0.32 },
          { dx: 0, dy: 0 },
          { dx: box.width * 0.22, dy: -box.height * 0.32 },
        ];
        for (const off of offsets) {
          page.drawText(wmText, {
            x: cx + off.dx - textWidth / 2,
            y: cyPdf + off.dy,
            size: fontSize,
            font,
            color: rgb(color.r, color.g, color.b),
            opacity,
            rotate: degrees(-26),
          });
        }
      }
    }
  }

  // 清除中繼資料與敏感容器
  doc.catalog.delete(PDFName.of('Metadata'));
  doc.context.trailerInfo.Info = undefined;

  onProgress?.({ percent: 90, label: '正在封裝證件影本 PDF...' });
  const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  onProgress?.({ percent: 100, label: '證件影本已完成' });

  return {
    bytes,
    pageCount: 1,
    flattened: Boolean(options.flattenedPage),
  };
}

// ==================================================
// 2. 送件包整理（PDF + 圖片混排、排序、旋轉、刪除、統一 A4 / 原尺寸）
// ==================================================

export interface PacketPdfSource {
  id: string;
  name: string;
  bytes: Uint8Array;
}

export interface PacketImageSource {
  id: string;
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
}

export type PacketPlanItem =
  | {
      kind: 'pdf';
      sourceId: string;
      pageIndex: number; // 0-based
      extraRotation: number; // 0 | 90 | 180 | 270
    }
  | {
      kind: 'image';
      sourceId: string;
      extraRotation: number; // 0 | 90 | 180 | 270
    };

export type PacketPaperMode = 'a4' | 'original';

export interface PacketPdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

export async function buildPacketPdf(
  pdfSources: PacketPdfSource[],
  imageSources: PacketImageSource[],
  plan: PacketPlanItem[],
  paperMode: PacketPaperMode = 'a4',
  onProgress?: ProgressCallback,
): Promise<PacketPdfResult> {
  if (!plan || plan.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '送件清單是空的',
      message: '請至少保留一頁 PDF 或一張圖片再匯出。',
      suggestion: '拖曳或選擇 PDF／圖片後即可排序並合併輸出。',
    });
  }

  onProgress?.({ percent: 8, label: '正在載入送件包來源檔案...' });
  const loadedPdfs = new Map<string, PDFDocument>();
  for (const src of pdfSources) {
    if (!plan.some((p) => p.kind === 'pdf' && p.sourceId === src.id)) continue;
    if (!hasPdfHeader(src.bytes)) {
      throw new PdfAppError({
        code: 'NOT_A_PDF',
        title: '這不是有效的 PDF 檔案',
        message: `「${src.name}」不是有效的 PDF 格式。`,
        suggestion: '請移除異常檔案後再試。',
        fileName: src.name,
      });
    }
    try {
      const doc = await PDFDocument.load(src.bytes, { ignoreEncryption: false, updateMetadata: false });
      if (doc.isEncrypted) {
        throw new PdfAppError({
          code: 'ENCRYPTED_PDF',
          title: '檔案已加密保護',
          message: `「${src.name}」設有密碼保護，無法直接納入送件包。`,
          suggestion: '請先使用「解除密碼」移除密碼後再加入。',
          fileName: src.name,
        });
      }
      loadedPdfs.set(src.id, doc);
    } catch (err) {
      throw err instanceof PdfAppError ? err : classifyPdfError(err, src.name);
    }
  }

  const outDoc = await PDFDocument.create();
  const embeddedImages = new Map<string, PDFImage>();

  for (const imgSrc of imageSources) {
    if (!plan.some((p) => p.kind === 'image' && p.sourceId === imgSrc.id)) continue;
    const img =
      imgSrc.mimeType === 'image/png'
        ? await outDoc.embedPng(imgSrc.bytes)
        : await outDoc.embedJpg(imgSrc.bytes);
    embeddedImages.set(imgSrc.id, img);
  }

  const a4Margin = 20;
  const a4Slot: RectSlot = {
    x: a4Margin,
    y: a4Margin,
    width: A4_PORTRAIT_PT.w - a4Margin * 2,
    height: A4_PORTRAIT_PT.h - a4Margin * 2,
  };

  for (let i = 0; i < plan.length; i += 1) {
    const item = plan[i];
    const extraRot = normalizeRotation(item.extraRotation || 0);

    if (item.kind === 'pdf') {
      const srcDoc = loadedPdfs.get(item.sourceId);
      if (!srcDoc || item.pageIndex < 0 || item.pageIndex >= srcDoc.getPageCount()) continue;
      const srcPage = srcDoc.getPage(item.pageIndex);
      const baseRot = normalizeRotation(srcPage.getRotation().angle);
      const totalRot = normalizeRotation(baseRot + extraRot);

      if (paperMode === 'original') {
        const [copied] = await outDoc.copyPages(srcDoc, [item.pageIndex]);
        copied.setRotation(degrees(totalRot));
        outDoc.addPage(copied);
      } else {
        const box = getEffectiveBox(srcPage);
        const embedded = await outDoc.embedPage(srcPage, {
          left: box.x,
          bottom: box.y,
          right: box.x + box.width,
          top: box.y + box.height,
        });
        const page = outDoc.addPage([A4_PORTRAIT_PT.w, A4_PORTRAIT_PT.h]);
        drawEmbeddedPageInSlot(page, embedded, totalRot, a4Slot);
      }
    } else {
      const img = embeddedImages.get(item.sourceId);
      if (!img) continue;

      if (paperMode === 'original') {
        const visW = extraRot === 90 || extraRot === 270 ? img.height * 0.75 : img.width * 0.75;
        const visH = extraRot === 90 || extraRot === 270 ? img.width * 0.75 : img.height * 0.75;
        const pageW = Math.max(1, visW);
        const pageH = Math.max(1, visH);
        const page = outDoc.addPage([pageW, pageH]);
        drawImageInSlot(page, img, extraRot, { x: 0, y: 0, width: pageW, height: pageH });
      } else {
        const page = outDoc.addPage([A4_PORTRAIT_PT.w, A4_PORTRAIT_PT.h]);
        drawImageInSlot(page, img, extraRot, a4Slot);
      }
    }

    if (i === plan.length - 1 || i % 4 === 0) {
      onProgress?.({
        percent: Math.round(18 + ((i + 1) / plan.length) * 70),
        label: `正在組裝第 ${i + 1} / ${plan.length} 頁...`,
      });
    }
  }

  onProgress?.({ percent: 92, label: '正在封裝送件包 PDF...' });
  const bytes = await outDoc.save();
  onProgress?.({ percent: 100, label: '送件包整理完成' });

  return { bytes, pageCount: outDoc.getPageCount() };
}

// ==================================================
// 3. 省紙排版（2 合 1 / 4 合 1 拼版至 A4 或 Letter）
// ==================================================

export type NupPerSheet = 2 | 4;
export type NupPaperSize = 'a4' | 'letter';
export type NupOrientation = 'auto' | 'portrait' | 'landscape';
export type NupMargin = 'none' | 'small' | 'medium';

export interface NupOptions {
  perSheet: NupPerSheet;
  paperSize: NupPaperSize;
  orientation: NupOrientation;
  margin: NupMargin;
  drawBorder: boolean;
}

export interface NupPdfResult {
  bytes: Uint8Array;
  sourcePageCount: number;
  outputSheetCount: number;
  sheetWidthPt: number;
  sheetHeightPt: number;
}

const NUP_MARGIN_PT: Record<NupMargin, { outer: number; gap: number }> = {
  none: { outer: 0, gap: 0 },
  small: { outer: 18, gap: 12 },
  medium: { outer: 32, gap: 20 },
};

export function resolveNupSheetDimensions(
  paperSize: NupPaperSize,
  orientation: NupOrientation,
  perSheet: NupPerSheet,
  firstSourceIsPortrait: boolean,
): { width: number; height: number; isLandscape: boolean } {
  const base = paperSize === 'letter' ? LETTER_PORTRAIT_PT : A4_PORTRAIT_PT;
  let isLandscape: boolean;
  if (orientation === 'landscape') {
    isLandscape = true;
  } else if (orientation === 'portrait') {
    isLandscape = false;
  } else {
    // 自動判斷：2 合 1 直式原稿採橫向左右並排；4 合 1 直式原稿採直向 2×2
    isLandscape = perSheet === 2 ? firstSourceIsPortrait : !firstSourceIsPortrait;
  }
  return {
    width: isLandscape ? base.h : base.w,
    height: isLandscape ? base.w : base.h,
    isLandscape,
  };
}

/**
 * 計算單張拼版紙上每格的 PDF 座標槽位（閱讀順序：由左至右、由上至下）
 */
export function computeNupSlots(
  sheetWidth: number,
  sheetHeight: number,
  perSheet: NupPerSheet,
  margin: NupMargin,
): RectSlot[] {
  const { outer, gap } = NUP_MARGIN_PT[margin];
  const cols = perSheet === 4 ? 2 : sheetWidth >= sheetHeight ? 2 : 1;
  const rows = perSheet === 4 ? 2 : sheetWidth >= sheetHeight ? 1 : 2;

  const cellW = Math.max(10, (sheetWidth - outer * 2 - gap * (cols - 1)) / cols);
  const cellH = Math.max(10, (sheetHeight - outer * 2 - gap * (rows - 1)) / rows);

  const slots: RectSlot[] = [];
  for (let r = 0; r < rows; r += 1) {
    // r = 0 為最上方一列（PDF Y 座標較大）
    const y = sheetHeight - outer - (r + 1) * cellH - r * gap;
    for (let c = 0; c < cols; c += 1) {
      const x = outer + c * (cellW + gap);
      slots.push({ x, y, width: cellW, height: cellH });
    }
  }
  return slots;
}

export async function buildNupPdf(
  input: { name: string; bytes: Uint8Array },
  options: NupOptions,
  onProgress?: ProgressCallback,
): Promise<NupPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 10, label: `正在讀取「${input.name}」...` });
  let srcDoc: PDFDocument;
  try {
    srcDoc = await PDFDocument.load(input.bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (err) {
    throw classifyPdfError(err, input.name);
  }
  if (srcDoc.isEncrypted) {
    throw new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: '檔案已加密保護',
      message: `「${input.name}」設有密碼保護，無法進行省紙排版。`,
      suggestion: '請先使用「解除密碼」移除密碼後再執行。',
      fileName: input.name,
    });
  }

  const srcPages = srcDoc.getPages();
  const sourcePageCount = srcPages.length;
  if (sourcePageCount === 0) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: 'PDF 沒有任何頁面',
      message: `「${input.name}」不含可排版頁面。`,
      suggestion: '請確認原檔內容正常。',
      fileName: input.name,
    });
  }

  const firstBox = getEffectiveBox(srcPages[0]);
  const firstRot = normalizeRotation(srcPages[0].getRotation().angle);
  const firstVisW = firstRot === 90 || firstRot === 270 ? firstBox.height : firstBox.width;
  const firstVisH = firstRot === 90 || firstRot === 270 ? firstBox.width : firstBox.height;
  const sheetDims = resolveNupSheetDimensions(
    options.paperSize,
    options.orientation,
    options.perSheet,
    firstVisH >= firstVisW,
  );
  const slots = computeNupSlots(
    sheetDims.width,
    sheetDims.height,
    options.perSheet,
    options.margin,
  );

  const outDoc = await PDFDocument.create();
  const outputSheetCount = Math.ceil(sourcePageCount / options.perSheet);

  for (let sheetIdx = 0; sheetIdx < outputSheetCount; sheetIdx += 1) {
    const outPage = outDoc.addPage([sheetDims.width, sheetDims.height]);

    for (let slotIdx = 0; slotIdx < options.perSheet; slotIdx += 1) {
      const srcIdx = sheetIdx * options.perSheet + slotIdx;
      if (srcIdx >= sourcePageCount) break;

      const srcPage = srcPages[srcIdx];
      const box = getEffectiveBox(srcPage);
      const rot = normalizeRotation(srcPage.getRotation().angle);
      const embedded = await outDoc.embedPage(srcPage, {
        left: box.x,
        bottom: box.y,
        right: box.x + box.width,
        top: box.y + box.height,
      });

      const slot = slots[slotIdx];
      drawEmbeddedPageInSlot(outPage, embedded, rot, slot);

      if (options.drawBorder) {
        outPage.drawRectangle({
          x: slot.x,
          y: slot.y,
          width: slot.width,
          height: slot.height,
          borderColor: rgb(0.72, 0.75, 0.78),
          borderWidth: 0.75,
        });
      }
    }

    onProgress?.({
      percent: Math.round(18 + ((sheetIdx + 1) / outputSheetCount) * 72),
      label: `正在拼版第 ${sheetIdx + 1} / ${outputSheetCount} 張...`,
    });
  }

  onProgress?.({ percent: 94, label: '正在封裝省紙排版 PDF...' });
  const bytes = await outDoc.save();
  onProgress?.({ percent: 100, label: '省紙排版完成' });

  return {
    bytes,
    sourcePageCount,
    outputSheetCount,
    sheetWidthPt: sheetDims.width,
    sheetHeightPt: sheetDims.height,
  };
}
