import {
  PDFDocument,
  PDFName,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { PdfAppError } from '../types/pdf';
import { needsUnicodeFont } from './font-loader';
import { classifyPdfError, hasPdfHeader } from './pdf-validation';
import type { ProgressCallback } from './page-ops';
import { computeRotatedImageDrawParams } from './stage2-ops';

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

function getVisualDimensions(
  box: { width: number; height: number },
  rotation: 0 | 90 | 180 | 270,
): { vw: number; vh: number } {
  if (rotation === 90 || rotation === 270) {
    return { vw: box.height, vh: box.width };
  }
  return { vw: box.width, vh: box.height };
}

function visualPointToPdf(
  box: { x: number; y: number; width: number; height: number },
  rotation: 0 | 90 | 180 | 270,
  vx: number,
  vyFromBottom: number,
): { x: number; y: number; rotateDeg: number } {
  if (rotation === 90) {
    return { x: box.x + vyFromBottom, y: box.y + box.height - vx, rotateDeg: -90 };
  }
  if (rotation === 180) {
    return { x: box.x + box.width - vx, y: box.y + box.height - vyFromBottom, rotateDeg: 180 };
  }
  if (rotation === 270) {
    return { x: box.x + box.width - vyFromBottom, y: box.y + vx, rotateDeg: 90 };
  }
  return { x: box.x + vx, y: box.y + vyFromBottom, rotateDeg: 0 };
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
  return { r: 0.1, g: 0.14, b: 0.18 };
}

async function loadEditablePdf(bytes: Uint8Array, fileName: string): Promise<PDFDocument> {
  if (!hasPdfHeader(bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${fileName}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
      fileName,
    });
  }

  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
  } catch (err) {
    throw classifyPdfError(err, fileName);
  }

  if (doc.isEncrypted) {
    throw new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: '檔案已加密保護',
      message: `「${fileName}」設有密碼保護，無法直接編輯或標記密文。`,
      suggestion: '請先使用「解除密碼」移除密碼後再操作。',
      fileName,
    });
  }

  return doc;
}

// =========================
// 1. 編輯 PDF（疊加文字、圖片、圖形、螢光標記，不修改原有文字）
// =========================

export interface EditImageAsset {
  id: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}

export type EditAnnotation =
  | {
      id: string;
      kind: 'text';
      pageNumber: number; // 1-based
      xRatio: number;
      yRatio: number;
      widthRatio: number;
      heightRatio: number;
      text: string;
      fontSize: number;
      colorHex: string;
      /** 預留字元間距欄位（pt），方便階段 5 擴充表格對齊打字 */
      characterSpacing?: number;
    }
  | {
      id: string;
      kind: 'image';
      pageNumber: number;
      xRatio: number;
      yRatio: number;
      widthRatio: number;
      heightRatio: number;
      assetId: string;
    }
  | {
      id: string;
      kind: 'rect' | 'rect-fill' | 'line' | 'highlight';
      pageNumber: number;
      xRatio: number;
      yRatio: number;
      widthRatio: number;
      heightRatio: number;
      colorHex: string;
      strokeWidth: number;
      opacity: number;
    };

export interface EditPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  appliedCount: number;
}

export function editAnnotationsNeedUnicodeFont(annotations: EditAnnotation[]): boolean {
  for (const ann of annotations) {
    if (ann.kind === 'text' && needsUnicodeFont(ann.text)) {
      return true;
    }
  }
  return false;
}

export async function applyEditsToPdf(
  input: { name: string; bytes: Uint8Array },
  annotations: EditAnnotation[],
  assets: EditImageAsset[],
  options: { fontBytes?: Uint8Array } = {},
  onProgress?: ProgressCallback,
): Promise<EditPdfResult> {
  if (!annotations || annotations.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未新增任何編輯標註',
      message: '請先在頁面上新增文字、圖片、圖形或螢光標記。',
      suggestion: '選擇上方工具並點擊或拖曳頁面即可新增標註。',
    });
  }

  onProgress?.({ percent: 12, label: `正在讀取「${input.name}」...` });
  const doc = await loadEditablePdf(input.bytes, input.name);
  const pages = doc.getPages();

  let unicodeFont: PDFFont | null = null;
  let asciiFont: PDFFont | null = null;

  if (editAnnotationsNeedUnicodeFont(annotations)) {
    if (!options.fontBytes) {
      throw new PdfAppError({
        code: 'UNKNOWN_ERROR',
        title: '缺少中文字型資料',
        message: '標註文字包含繁體中文，但尚未載入思源黑體。',
        suggestion: '請重新整理頁面後再試一次。',
      });
    }
    onProgress?.({ percent: 25, label: '正在嵌入思源黑體中文字型...' });
    doc.registerFontkit(fontkit);
    unicodeFont = await doc.embedFont(options.fontBytes, { subset: true });
  }

  const embeddedImages = new Map<string, PDFImage>();
  for (const asset of assets) {
    if (!annotations.some((a) => a.kind === 'image' && a.assetId === asset.id)) continue;
    const img =
      asset.mimeType === 'image/png'
        ? await doc.embedPng(asset.bytes)
        : await doc.embedJpg(asset.bytes);
    embeddedImages.set(asset.id, img);
  }

  let appliedCount = 0;

  for (let i = 0; i < annotations.length; i += 1) {
    const ann = annotations[i];
    if (ann.pageNumber < 1 || ann.pageNumber > pages.length) continue;

    const page = pages[ann.pageNumber - 1];
    const box = getEffectiveBox(page);
    const rotation = normalizeRotation(page.getRotation().angle);
    const { vw, vh } = getVisualDimensions(box, rotation);

    if (ann.kind === 'text') {
      const text = ann.text.trimEnd();
      if (!text) continue;
      let font: PDFFont;
      if (needsUnicodeFont(text)) {
        font = unicodeFont!;
      } else {
        if (!asciiFont) asciiFont = await doc.embedFont(StandardFonts.Helvetica);
        font = asciiFont;
      }

      const color = parseHexColor(ann.colorHex);
      const size = Math.max(8, Math.min(96, ann.fontSize || 16));
      const lines = text.split(/\r?\n/);
      const lineHeight = size * 1.3;
      const vx = ann.xRatio * vw;
      const firstLineBaselineFromTop = ann.yRatio * vh + size;

      lines.forEach((lineStr, lineIdx) => {
        if (!lineStr) return;
        const vyFromBottom = vh - (firstLineBaselineFromTop + lineIdx * lineHeight);
        const pt = visualPointToPdf(box, rotation, vx, vyFromBottom);
        page.drawText(lineStr, {
          x: pt.x,
          y: pt.y,
          size,
          font,
          color: rgb(color.r, color.g, color.b),
          rotate: degrees(pt.rotateDeg),
          characterSpacing: ann.characterSpacing,
        });
      });
      appliedCount += 1;
    } else if (ann.kind === 'image') {
      const img = embeddedImages.get(ann.assetId);
      if (!img) continue;
      const draw = computeRotatedImageDrawParams(box, rotation, ann);
      page.drawImage(img, {
        x: draw.x,
        y: draw.y,
        width: draw.width,
        height: draw.height,
        rotate: degrees(draw.rotateDeg),
      });
      appliedCount += 1;
    } else if (ann.kind === 'rect' || ann.kind === 'rect-fill' || ann.kind === 'highlight') {
      const draw = computeRotatedImageDrawParams(box, rotation, ann);
      const color = parseHexColor(ann.colorHex);
      const rgbColor = rgb(color.r, color.g, color.b);

      if (ann.kind === 'rect') {
        page.drawRectangle({
          x: draw.x,
          y: draw.y,
          width: draw.width,
          height: draw.height,
          borderColor: rgbColor,
          borderWidth: Math.max(1, ann.strokeWidth || 2),
          borderOpacity: ann.opacity,
          rotate: degrees(draw.rotateDeg),
        });
      } else {
        page.drawRectangle({
          x: draw.x,
          y: draw.y,
          width: draw.width,
          height: draw.height,
          color: rgbColor,
          opacity: ann.kind === 'highlight' ? Math.min(0.55, Math.max(0.15, ann.opacity)) : ann.opacity,
          rotate: degrees(draw.rotateDeg),
        });
      }
      appliedCount += 1;
    } else if (ann.kind === 'line') {
      const color = parseHexColor(ann.colorHex);
      const startVx = ann.xRatio * vw;
      const startVy = vh - ann.yRatio * vh;
      const endVx = (ann.xRatio + ann.widthRatio) * vw;
      const endVy = vh - (ann.yRatio + ann.heightRatio) * vh;

      const p1 = visualPointToPdf(box, rotation, startVx, startVy);
      const p2 = visualPointToPdf(box, rotation, endVx, endVy);
      page.drawLine({
        start: { x: p1.x, y: p1.y },
        end: { x: p2.x, y: p2.y },
        thickness: Math.max(1, ann.strokeWidth || 2),
        color: rgb(color.r, color.g, color.b),
        opacity: ann.opacity,
      });
      appliedCount += 1;
    }

    onProgress?.({
      percent: Math.round(30 + ((i + 1) / annotations.length) * 58),
      label: `正在寫入標註 (${i + 1} / ${annotations.length})...`,
    });
  }

  onProgress?.({ percent: 93, label: '正在封裝編輯後的 PDF...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '編輯完成' });

  return { bytes, pageCount: pages.length, appliedCount };
}

// =========================
// 2. 標記密文（真・去識別化重建全新 PDF）
// =========================

export interface RedactedRasterPage {
  pageNumber: number; // 1-based
  imageBytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  visualWidthPt: number;
  visualHeightPt: number;
}

export interface RedactPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  rasterizedPagesCount: number;
}

export interface RedactHiddenContentRisks {
  hasOptionalContentLayers: boolean;
  croppedPageNumbers: number[];
  pagesRequiringRasterization: number[];
}

/**
 * 檢查 PDF 是否含有可能隱藏敏感文字的結構：
 * 1. 頁級 CropBox 小於 MediaBox（例如曾經「裁剪頁面」僅隱藏邊緣內容，實際文字仍存在於 MediaBox）
 * 2. 文件級 /OCProperties（可選隱藏圖層）
 */
export async function inspectRedactionHiddenRisks(input: {
  name: string;
  bytes: Uint8Array;
}): Promise<RedactHiddenContentRisks> {
  const srcDoc = await loadEditablePdf(input.bytes, input.name);
  const hasOptionalContentLayers = srcDoc.catalog.has(PDFName.of('OCProperties'));
  const pages = srcDoc.getPages();
  const croppedPageNumbers: number[] = [];
  const eps = 0.5;

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const isCropped =
      Boolean(crop) &&
      crop.width > 0 &&
      crop.height > 0 &&
      (crop.x > media.x + eps ||
        crop.y > media.y + eps ||
        crop.x + crop.width < media.x + media.width - eps ||
        crop.y + crop.height < media.y + media.height - eps);
    if (isCropped) {
      croppedPageNumbers.push(i + 1);
    }
  }

  const pagesRequiringRasterization = hasOptionalContentLayers
    ? pages.map((_, idx) => idx + 1)
    : croppedPageNumbers;

  return {
    hasOptionalContentLayers,
    croppedPageNumbers,
    pagesRequiringRasterization,
  };
}

/**
 * 真・去識別化重建全新 PDF：
 * 1. 建立全新空白 PDFDocument（不複製原檔 Catalog 中的 /Outlines 書籤、/Names 附件、/Metadata XMP、/AcroForm 或 JS）
 * 2. 有標記密文的頁面（或使用者勾選「全部轉影像」）直接嵌入已繪上黑框的 200 DPI 點陣影像，原文字與物件完全不存在
 * 3. 其餘未標記頁僅複製頁面並主動刪除頁面 /Annots（註解／連結）與 /Metadata
 * 4. 徹底清空所有 Info 中繼資料欄位（Title / Author / Subject / Keywords / Creator / Producer）
 */
export async function buildRedactedPdf(
  input: { name: string; bytes: Uint8Array },
  rasterizedPages: RedactedRasterPage[],
  onProgress?: ProgressCallback,
): Promise<RedactPdfResult> {
  if (!rasterizedPages || rasterizedPages.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未標記任何密文區域',
      message: '請先在頁面上框選至少一個要永久遮蔽的區域，或勾選「將整份文件轉為影像」。',
      suggestion: '在右側預覽頁面上按住拖曳即可畫出黑色遮蔽框。',
    });
  }

  onProgress?.({ percent: 10, label: '正在初始化全新去識別化 PDF 文件...' });
  const srcDoc = await loadEditablePdf(input.bytes, input.name);
  const totalPages = srcDoc.getPageCount();
  const rasterMap = new Map<number, RedactedRasterPage>();
  for (const rp of rasterizedPages) {
    rasterMap.set(rp.pageNumber, rp);
  }

  const cleanDoc = await PDFDocument.create({ updateMetadata: false });

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    const raster = rasterMap.get(pageNum);
    onProgress?.({
      percent: Math.round(15 + (pageNum / totalPages) * 70),
      label: raster
        ? `正在將第 ${pageNum} / ${totalPages} 頁以影像重建（永久移除原文字）...`
        : `正在清理第 ${pageNum} / ${totalPages} 頁（移除註解與殘留資料）...`,
    });

    if (raster) {
      const embedded =
        raster.mimeType === 'image/png'
          ? await cleanDoc.embedPng(raster.imageBytes)
          : await cleanDoc.embedJpg(raster.imageBytes);

      const page = cleanDoc.addPage([
        Math.max(1, raster.visualWidthPt),
        Math.max(1, raster.visualHeightPt),
      ]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: raster.visualWidthPt,
        height: raster.visualHeightPt,
      });
    } else {
      const [copied] = await cleanDoc.copyPages(srcDoc, [pageNum - 1]);
      const srcAngle = normalizeRotation(srcDoc.getPage(pageNum - 1).getRotation().angle);
      if (srcAngle !== 0) {
        copied.setRotation(degrees(srcAngle));
      }
      // 清除頁面上可能殘留機密內容的註解（/Annots）、頁級中繼資料（/Metadata）、內嵌縮圖（/Thumb）、附加動作（/AA）與結構資訊
      copied.node.delete(PDFName.of('Annots'));
      copied.node.delete(PDFName.of('Metadata'));
      copied.node.delete(PDFName.of('PieceInfo'));
      copied.node.delete(PDFName.of('StructParents'));
      copied.node.delete(PDFName.of('Thumb'));
      copied.node.delete(PDFName.of('AA'));
      cleanDoc.addPage(copied);
    }
  }

  onProgress?.({ percent: 88, label: '正在徹底清除中繼資料、書籤、附件與註解...' });

  // 清除 Catalog 上所有可能殘留的敏感容器（書籤、附件、XMP、AcroForm、OpenAction、隱藏圖層）
  cleanDoc.catalog.delete(PDFName.of('Outlines'));
  cleanDoc.catalog.delete(PDFName.of('Names'));
  cleanDoc.catalog.delete(PDFName.of('AF'));
  cleanDoc.catalog.delete(PDFName.of('Metadata'));
  cleanDoc.catalog.delete(PDFName.of('AcroForm'));
  cleanDoc.catalog.delete(PDFName.of('OpenAction'));
  cleanDoc.catalog.delete(PDFName.of('AA'));
  cleanDoc.catalog.delete(PDFName.of('PieceInfo'));
  cleanDoc.catalog.delete(PDFName.of('StructTreeRoot'));
  cleanDoc.catalog.delete(PDFName.of('OCProperties'));

  // 徹底清空 Info 字典中繼資料，並在儲存時關閉自動寫入 Creator/Producer
  cleanDoc.setTitle('');
  cleanDoc.setAuthor('');
  cleanDoc.setSubject('');
  cleanDoc.setKeywords([]);
  cleanDoc.setCreator('');
  cleanDoc.setProducer('');
  cleanDoc.context.trailerInfo.Info = undefined;

  onProgress?.({ percent: 94, label: '正在封裝全新去識別化 PDF...' });
  const bytes = await cleanDoc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
  });

  onProgress?.({ percent: 100, label: '密文處理完成' });

  return {
    bytes,
    pageCount: totalPages,
    rasterizedPagesCount: rasterMap.size,
  };
}
