import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { PdfAppError } from '../types/pdf';
import { classifyPdfError, hasPdfHeader, sanitizeOutputFilename } from './pdf-validation';
import { createZipArchive } from './zip';
import { expandPageNumberTemplate } from './date-format';
import { needsUnicodeFont } from './font-loader';

export interface OperationProgress {
  percent: number;
  label: string;
}

export type ProgressCallback = (progress: OperationProgress) => void;

const MM_TO_PT = 72 / 25.4;

function normalizeRotation(angle: number): 0 | 90 | 180 | 270 {
  const norm = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

async function loadValidatedPdf(bytes: Uint8Array, fileName: string): Promise<PDFDocument> {
  if (!hasPdfHeader(bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${fileName}」的內容不是 PDF 格式。`,
      suggestion: '請確認您選擇的是正確的 PDF 檔案。',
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
      message: `「${fileName}」設有密碼保護，無法直接進行此頁面操作。`,
      suggestion: '請先解除檔案密碼後再重新匯入（本工具箱的「解除密碼」將於階段 3 提供）。',
      fileName,
    });
  }

  let count: number;
  try {
    count = doc.getPageCount();
  } catch (err) {
    throw classifyPdfError(err, fileName);
  }

  if (count < 1) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: 'PDF 沒有任何頁面',
      message: `「${fileName}」不含可讀取的頁面。`,
      suggestion: '請確認原檔是否完整。',
      fileName,
    });
  }

  return doc;
}

function getEffectiveBox(page: PDFPage): { x: number; y: number; width: number; height: number } {
  const crop = page.getCropBox();
  if (crop && crop.width > 0 && crop.height > 0) {
    return crop;
  }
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
  return { r: 0.15, g: 0.18, b: 0.22 };
}

/**
 * 將使用者視覺座標 (vx, vy)（原點在視覺左下角，vw × vh）轉換為未旋轉 PDF 頁面座標與文字旋轉角度
 */
function visualPointToPdfPoint(
  box: { x: number; y: number; width: number; height: number },
  rotation: 0 | 90 | 180 | 270,
  vx: number,
  vy: number,
): { x: number; y: number; textRotate: number } {
  if (rotation === 90) {
    // 頁面順時針轉 90°：視覺寬 = box.height，視覺高 = box.width
    return {
      x: box.x + vy,
      y: box.y + box.height - vx,
      textRotate: -90,
    };
  }
  if (rotation === 180) {
    return {
      x: box.x + box.width - vx,
      y: box.y + box.height - vy,
      textRotate: 180,
    };
  }
  if (rotation === 270) {
    return {
      x: box.x + box.width - vy,
      y: box.y + vx,
      textRotate: 90,
    };
  }
  return {
    x: box.x + vx,
    y: box.y + vy,
    textRotate: 0,
  };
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

// =========================
// 1. 拆分 PDF (Split)
// =========================

export interface SplitGroupInput {
  label: string;
  pages: number[]; // 1-based
}

export interface SplitOutputFile {
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  label: string;
}

export interface SplitPdfResult {
  files: SplitOutputFile[];
  zipBytes: Uint8Array | null;
  suggestedFileName: string;
  isZip: boolean;
  totalOutputPages: number;
}

export async function splitPdf(
  input: { name: string; bytes: Uint8Array },
  groups: SplitGroupInput[],
  onProgress?: ProgressCallback,
): Promise<SplitPdfResult> {
  if (!groups || groups.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '沒有可拆分的範圍',
      message: '請至少指定一組頁碼範圍。',
      suggestion: '例如輸入「1-2, 3-5」或選擇「每頁拆成獨立檔案」。',
    });
  }

  onProgress?.({ percent: 8, label: `正在讀取「${input.name}」...` });
  const srcDoc = await loadValidatedPdf(input.bytes, input.name);
  const totalPages = srcDoc.getPageCount();
  const baseName = input.name.replace(/\.pdf$/i, '') || '拆分結果';
  const outputs: SplitOutputFile[] = [];
  let totalOutputPages = 0;

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    onProgress?.({
      percent: Math.round(10 + ((i + 0.5) / groups.length) * 75),
      label: `正在產生第 ${i + 1} / ${groups.length} 份拆分檔案（${group.label}）...`,
    });

    const outDoc = await PDFDocument.create();
    const zeroBased = group.pages.map((p) => {
      if (p < 1 || p > totalPages) {
        throw new PdfAppError({
          code: 'EMPTY_INPUT',
          title: '頁碼超出範圍',
          message: `第 ${p} 頁超出文件總頁數（共 ${totalPages} 頁）。`,
          suggestion: `請確認所有頁碼都在 1 至 ${totalPages} 之間。`,
        });
      }
      return p - 1;
    });

    const copied = await outDoc.copyPages(srcDoc, zeroBased);
    for (let k = 0; k < copied.length; k += 1) {
      const srcAngle = normalizeRotation(srcDoc.getPage(zeroBased[k]).getRotation().angle);
      if (srcAngle !== 0) {
        copied[k].setRotation(degrees(srcAngle));
      }
      outDoc.addPage(copied[k]);
    }

    const bytes = await outDoc.save();
    const safeFileName = sanitizeOutputFilename(`${baseName}_${group.label}.pdf`);
    outputs.push({
      name: safeFileName,
      bytes,
      pageCount: copied.length,
      label: group.label,
    });
    totalOutputPages += copied.length;
  }

  if (outputs.length === 1) {
    onProgress?.({ percent: 100, label: '拆分完成' });
    return {
      files: outputs,
      zipBytes: null,
      suggestedFileName: outputs[0].name,
      isZip: false,
      totalOutputPages,
    };
  }

  onProgress?.({ percent: 92, label: `正在將 ${outputs.length} 份 PDF 打包為 ZIP...` });
  const zipBytes = createZipArchive(outputs.map((f) => ({ name: f.name, bytes: f.bytes })));
  const safeZipName = `${sanitizeOutputFilename(baseName, '拆分結果.pdf').replace(/\.pdf$/i, '')}_拆分.zip`;

  onProgress?.({ percent: 100, label: '拆分與打包完成' });
  return {
    files: outputs,
    zipBytes,
    suggestedFileName: safeZipName,
    isZip: true,
    totalOutputPages,
  };
}

// =========================
// 2. 整理頁面 (Organize: reorder, delete, insert)
// =========================

export interface OrganizeSource {
  id: string;
  name: string;
  bytes: Uint8Array;
}

export interface OrganizePlanItem {
  sourceId: string;
  pageIndex: number; // 0-based
  extraRotation?: number;
}

export interface OrganizePdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

export async function organizePdf(
  sources: OrganizeSource[],
  plan: OrganizePlanItem[],
  onProgress?: ProgressCallback,
): Promise<OrganizePdfResult> {
  if (!plan || plan.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '無法輸出空白文件',
      message: '請至少保留 1 頁頁面再匯出。',
      suggestion: '您可以插入其他 PDF 頁面，或重新選擇檔案。',
    });
  }

  const loadedDocs = new Map<string, PDFDocument>();
  const neededIds = new Set(plan.map((item) => item.sourceId));

  let loadedIdx = 0;
  for (const src of sources) {
    if (!neededIds.has(src.id)) continue;
    loadedIdx += 1;
    onProgress?.({
      percent: Math.round((loadedIdx / Math.max(1, neededIds.size)) * 35),
      label: `正在讀取「${src.name}」...`,
    });
    loadedDocs.set(src.id, await loadValidatedPdf(src.bytes, src.name));
  }

  const outDoc = await PDFDocument.create();

  for (let i = 0; i < plan.length; i += 1) {
    const step = plan[i];
    const srcDoc = loadedDocs.get(step.sourceId);
    if (!srcDoc) {
      throw new PdfAppError({
        code: 'UNKNOWN_ERROR',
        title: '找不到來源檔案',
        message: '整理清單中有頁面找不到對應的來源 PDF。',
        suggestion: '請重新加入檔案後再試一次。',
      });
    }

    if (step.pageIndex < 0 || step.pageIndex >= srcDoc.getPageCount()) {
      throw new PdfAppError({
        code: 'EMPTY_INPUT',
        title: '頁碼索引無效',
        message: `第 ${step.pageIndex + 1} 頁超出來源檔案範圍。`,
        suggestion: '請重新整理頁面清單後再試。',
      });
    }

    const [copied] = await outDoc.copyPages(srcDoc, [step.pageIndex]);
    const baseAngle = normalizeRotation(srcDoc.getPage(step.pageIndex).getRotation().angle);
    const finalAngle = normalizeRotation(baseAngle + (step.extraRotation ?? 0));
    if (finalAngle !== 0 || step.extraRotation) {
      copied.setRotation(degrees(finalAngle));
    }
    outDoc.addPage(copied);

    if (i === plan.length - 1 || i % 5 === 0) {
      onProgress?.({
        percent: Math.round(35 + ((i + 1) / plan.length) * 55),
        label: `正在重組頁面 (${i + 1} / ${plan.length})...`,
      });
    }
  }

  onProgress?.({ percent: 94, label: '正在封裝整理後的 PDF...' });
  const bytes = await outDoc.save();
  onProgress?.({ percent: 100, label: '整理完成' });
  return { bytes, pageCount: plan.length };
}

// =========================
// 3. 旋轉頁面 (Rotate)
// =========================

export interface RotatePdfResult {
  bytes: Uint8Array;
  pageCount: number;
  rotatedCount: number;
}

export async function rotatePdf(
  input: { name: string; bytes: Uint8Array },
  deltaByPageIndex: Record<number, number>,
  onProgress?: ProgressCallback,
): Promise<RotatePdfResult> {
  onProgress?.({ percent: 15, label: `正在讀取「${input.name}」...` });
  const doc = await loadValidatedPdf(input.bytes, input.name);
  const pages = doc.getPages();
  let rotatedCount = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const delta = deltaByPageIndex[i] ?? 0;
    if (delta !== 0) {
      const current = normalizeRotation(pages[i].getRotation().angle);
      const next = normalizeRotation(current + delta);
      pages[i].setRotation(degrees(next));
      rotatedCount += 1;
    }
    if (i === pages.length - 1 || i % 8 === 0) {
      onProgress?.({
        percent: Math.round(20 + ((i + 1) / pages.length) * 65),
        label: `正在套用旋轉角度 (${i + 1} / ${pages.length})...`,
      });
    }
  }

  onProgress?.({ percent: 92, label: '正在儲存旋轉後的 PDF...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '旋轉完成' });
  return { bytes, pageCount: pages.length, rotatedCount };
}

// =========================
// 4. 裁剪頁面 (Crop — sets CropBox only)
// =========================

export type CropUnit = 'percent' | 'mm' | 'pt';

export interface CropOptions {
  top: number;
  right: number;
  bottom: number;
  left: number;
  unit: CropUnit;
  targetPages: 'all' | number[]; // 1-based page numbers
}

export interface CropPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  croppedCount: number;
}

export async function cropPdf(
  input: { name: string; bytes: Uint8Array },
  options: CropOptions,
  onProgress?: ProgressCallback,
): Promise<CropPdfResult> {
  if (options.top < 0 || options.right < 0 || options.bottom < 0 || options.left < 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '裁剪邊距不可為負數',
      message: '上、下、左、右裁剪數值都必須大於或等於 0。',
      suggestion: '請輸入 0 以上的數字。',
    });
  }

  onProgress?.({ percent: 12, label: `正在讀取「${input.name}」...` });
  const doc = await loadValidatedPdf(input.bytes, input.name);
  const pages = doc.getPages();
  const targetSet =
    options.targetPages === 'all' ? null : new Set(options.targetPages);
  let croppedCount = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const pageNum = i + 1;
    if (targetSet && !targetSet.has(pageNum)) continue;

    const page = pages[i];
    const box = getEffectiveBox(page);
    const rotation = normalizeRotation(page.getRotation().angle);
    const { vw, vh } = getVisualDimensions(box, rotation);

    const toPt = (val: number, axisSize: number): number => {
      if (options.unit === 'percent') return (val / 100) * axisSize;
      if (options.unit === 'mm') return val * MM_TO_PT;
      return val;
    };

    const vTop = toPt(options.top, vh);
    const vBottom = toPt(options.bottom, vh);
    const vLeft = toPt(options.left, vw);
    const vRight = toPt(options.right, vw);

    if (vLeft + vRight >= vw - 10 || vTop + vBottom >= vh - 10) {
      throw new PdfAppError({
        code: 'EMPTY_INPUT',
        title: '裁剪範圍過大',
        message: `第 ${pageNum} 頁在套用裁剪後剩下的可視寬度或高度過小。`,
        suggestion: '請調小裁剪邊距數值（至少保留 10 pt 以上的可視畫面）。',
      });
    }

    // 將視覺邊距對應回未旋轉的 PDF 座標系
    let uLeft = vLeft;
    let uRight = vRight;
    let uTop = vTop;
    let uBottom = vBottom;

    if (rotation === 90) {
      uLeft = vTop;
      uTop = vRight;
      uRight = vBottom;
      uBottom = vLeft;
    } else if (rotation === 180) {
      uLeft = vRight;
      uTop = vBottom;
      uRight = vLeft;
      uBottom = vTop;
    } else if (rotation === 270) {
      uLeft = vBottom;
      uTop = vLeft;
      uRight = vTop;
      uBottom = vRight;
    }

    const newX = box.x + uLeft;
    const newY = box.y + uBottom;
    const newW = box.width - uLeft - uRight;
    const newH = box.height - uTop - uBottom;

    page.setCropBox(newX, newY, newW, newH);
    croppedCount += 1;

    if (i === pages.length - 1 || i % 8 === 0) {
      onProgress?.({
        percent: Math.round(15 + ((i + 1) / pages.length) * 70),
        label: `正在套用裁剪邊界 (${i + 1} / ${pages.length})...`,
      });
    }
  }

  onProgress?.({ percent: 92, label: '正在儲存裁剪後的 PDF...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '裁剪完成' });
  return { bytes, pageCount: pages.length, croppedCount };
}

// =========================
// 5. 加上頁碼 (Page Numbers)
// =========================

export type PageNumberPosition =
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'top-left'
  | 'top-center'
  | 'top-right';

export interface PageNumberOptions {
  position: PageNumberPosition;
  format: string; // e.g. '第 {n} / {total} 頁'
  startNumber: number;
  fromPage: number; // 1-based page index where numbering starts
  fontSize: number;
  marginPt: number;
  colorHex?: string;
  fontBytes?: Uint8Array; // NotoSansTC-Regular.otf when needed
}

export interface PageNumberResult {
  bytes: Uint8Array;
  pageCount: number;
  numberedCount: number;
}

export async function addPageNumbers(
  input: { name: string; bytes: Uint8Array },
  options: PageNumberOptions,
  onProgress?: ProgressCallback,
): Promise<PageNumberResult> {
  onProgress?.({ percent: 10, label: `正在讀取「${input.name}」...` });
  const doc = await loadValidatedPdf(input.bytes, input.name);
  const pages = doc.getPages();
  const totalPages = pages.length;

  if (!Number.isFinite(options.startNumber) || Math.floor(options.startNumber) < 1) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '起始編號格式不正確',
      message: '起始編號必須為 1 以上的正整數（不可為 0 或負數）。',
      suggestion: '請輸入 1 或其他正整數作為起始頁碼。',
    });
  }
  if (!Number.isFinite(options.fromPage) || Math.floor(options.fromPage) < 1) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '起始套用頁數格式不正確',
      message: '「從第幾頁開始標示」必須為 1 以上的正整數。',
      suggestion: `請輸入 1 至 ${totalPages} 之間的頁碼。`,
    });
  }
  const fromPage = Math.floor(options.fromPage);
  if (fromPage > totalPages) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '起始套用頁數超出總頁數',
      message: `您設定從第 ${fromPage} 頁開始標示，但這份檔案只有 ${totalPages} 頁。`,
      suggestion: `請輸入 1 至 ${totalPages} 之間的數字。`,
    });
  }
  const startNumber = Math.floor(options.startNumber);
  const fontSize = Math.max(6, Math.min(72, options.fontSize || 11));
  const marginPt = Math.max(8, Math.min(144, options.marginPt || 28));
  const format = (options.format || '{n}').trim() || '{n}';
  const color = parseHexColor(options.colorHex || '#2c3640');

  const numberedTotal = totalPages - fromPage + 1;
  const totalDisplay = startNumber + numberedTotal - 1;
  const nowDate = new Date();
  const sampleText = expandPageNumberTemplate(format, totalDisplay, totalDisplay, nowDate);

  let font: PDFFont;
  if (needsUnicodeFont(sampleText)) {
    if (!options.fontBytes) {
      throw new PdfAppError({
        code: 'UNKNOWN_ERROR',
        title: '缺少中文字型資料',
        message: '頁碼格式包含中文或特殊字元，但尚未載入思源黑體字型。',
        suggestion: '請重新整理頁面後再試一次。',
      });
    }
    onProgress?.({ percent: 25, label: '正在嵌入思源黑體中文字型...' });
    doc.registerFontkit(fontkit);
    font = await doc.embedFont(options.fontBytes, { subset: true });
  } else {
    font = await doc.embedFont(StandardFonts.Helvetica);
  }

  let numberedCount = 0;

  for (let i = fromPage - 1; i < totalPages; i += 1) {
    const page = pages[i];
    const currentNum = startNumber + (i - (fromPage - 1));
    const label = expandPageNumberTemplate(format, currentNum, totalDisplay, nowDate);

    const box = getEffectiveBox(page);
    const rotation = normalizeRotation(page.getRotation().angle);
    const { vw, vh } = getVisualDimensions(box, rotation);
    const textWidth = font.widthOfTextAtSize(label, fontSize);
    const textHeight = font.heightAtSize(fontSize);

    let vx = marginPt;
    if (options.position.endsWith('center')) {
      vx = (vw - textWidth) / 2;
    } else if (options.position.endsWith('right')) {
      vx = vw - marginPt - textWidth;
    }

    const vy = options.position.startsWith('top')
      ? vh - marginPt - textHeight
      : marginPt;

    const pt = visualPointToPdfPoint(box, rotation, vx, vy);
    page.drawText(label, {
      x: pt.x,
      y: pt.y,
      size: fontSize,
      font,
      color: rgb(color.r, color.g, color.b),
      rotate: degrees(pt.textRotate),
    });
    numberedCount += 1;

    if (i === totalPages - 1 || i % 8 === 0) {
      onProgress?.({
        percent: Math.round(30 + ((i + 1) / totalPages) * 58),
        label: `正在寫入頁碼 (${numberedCount} / ${numberedTotal})...`,
      });
    }
  }

  onProgress?.({ percent: 93, label: '正在封裝加上頁碼後的 PDF...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '頁碼加入完成' });
  return { bytes, pageCount: totalPages, numberedCount };
}

// =========================
// 6. 加上浮水印 (Watermark: text or image)
// =========================

export type WatermarkLayout = 'center' | 'tile';

export interface TextWatermarkOptions {
  kind: 'text';
  text: string;
  fontSize: number;
  colorHex: string;
  opacity: number;
  angle: number;
  layout: WatermarkLayout;
  targetPages: 'all' | number[];
  fontBytes?: Uint8Array;
}

export interface ImageWatermarkOptions {
  kind: 'image';
  imageBytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  scalePercent: number; // 10 - 95 (% of visual width)
  opacity: number;
  angle: number;
  layout: WatermarkLayout;
  targetPages: 'all' | number[];
}

export type WatermarkOptions = TextWatermarkOptions | ImageWatermarkOptions;

export interface WatermarkResult {
  bytes: Uint8Array;
  pageCount: number;
  watermarkedCount: number;
}

function drawRotatedCenteredText(
  page: PDFPage,
  text: string,
  font: PDFFont,
  fontSize: number,
  color: { r: number; g: number; b: number },
  opacity: number,
  box: { x: number; y: number; width: number; height: number },
  pageRot: 0 | 90 | 180 | 270,
  centerVx: number,
  centerVy: number,
  angleDeg: number,
): void {
  const tw = font.widthOfTextAtSize(text, fontSize);
  const th = font.heightAtSize(fontSize);
  const rad = (angleDeg * Math.PI) / 180;
  // 使旋轉後文字的幾何中心精準落在 (centerVx, centerVy)
  const dx = (-tw / 2) * Math.cos(rad) - (-th / 3) * Math.sin(rad);
  const dy = (-tw / 2) * Math.sin(rad) + (-th / 3) * Math.cos(rad);
  const pt = visualPointToPdfPoint(box, pageRot, centerVx + dx, centerVy + dy);
  page.drawText(text, {
    x: pt.x,
    y: pt.y,
    size: fontSize,
    font,
    color: rgb(color.r, color.g, color.b),
    opacity,
    rotate: degrees(pt.textRotate + angleDeg),
  });
}

function drawRotatedCenteredImage(
  page: PDFPage,
  image: PDFImage,
  drawW: number,
  drawH: number,
  opacity: number,
  box: { x: number; y: number; width: number; height: number },
  pageRot: 0 | 90 | 180 | 270,
  centerVx: number,
  centerVy: number,
  angleDeg: number,
): void {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = (-drawW / 2) * Math.cos(rad) - (-drawH / 2) * Math.sin(rad);
  const dy = (-drawW / 2) * Math.sin(rad) + (-drawH / 2) * Math.cos(rad);
  const pt = visualPointToPdfPoint(box, pageRot, centerVx + dx, centerVy + dy);
  page.drawImage(image, {
    x: pt.x,
    y: pt.y,
    width: drawW,
    height: drawH,
    opacity,
    rotate: degrees(pt.textRotate + angleDeg),
  });
}

export async function addWatermark(
  input: { name: string; bytes: Uint8Array },
  options: WatermarkOptions,
  onProgress?: ProgressCallback,
): Promise<WatermarkResult> {
  onProgress?.({ percent: 10, label: `正在讀取「${input.name}」...` });
  const doc = await loadValidatedPdf(input.bytes, input.name);
  const pages = doc.getPages();
  const targetSet = options.targetPages === 'all' ? null : new Set(options.targetPages);
  const opacity = Math.max(0.05, Math.min(1, options.opacity));
  const angle = Number.isFinite(options.angle) ? options.angle : 0;

  let font: PDFFont | null = null;
  let embeddedImg: PDFImage | null = null;

  if (options.kind === 'text') {
    const text = options.text.trim();
    if (!text) {
      throw new PdfAppError({
        code: 'EMPTY_INPUT',
        title: '尚未輸入浮水印文字',
        message: '請輸入要疊加在頁面上的浮水印文字。',
        suggestion: '例如輸入「僅供內部審閱」或「機密文件」。',
      });
    }
    if (needsUnicodeFont(text)) {
      if (!options.fontBytes) {
        throw new PdfAppError({
          code: 'UNKNOWN_ERROR',
          title: '缺少中文字型資料',
          message: '浮水印包含中文或特殊字元，但尚未載入思源黑體字型。',
          suggestion: '請重新整理頁面後再試一次。',
        });
      }
      onProgress?.({ percent: 24, label: '正在嵌入思源黑體中文字型...' });
      doc.registerFontkit(fontkit);
      font = await doc.embedFont(options.fontBytes, { subset: true });
    } else {
      font = await doc.embedFont(StandardFonts.HelveticaBold);
    }
  } else {
    onProgress?.({ percent: 24, label: '正在處理浮水印圖片...' });
    try {
      embeddedImg =
        options.mimeType === 'image/png'
          ? await doc.embedPng(options.imageBytes)
          : await doc.embedJpg(options.imageBytes);
    } catch (err) {
      throw new PdfAppError({
        code: 'CORRUPTED_PDF',
        title: '浮水印圖片無法讀取',
        message: '上傳的圖片檔案可能已損毀或格式不符（僅支援 PNG 與 JPG）。',
        suggestion: '請重新選擇一張有效的 PNG 或 JPG 圖片。',
        cause: err,
      });
    }
  }

  let watermarkedCount = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const pageNum = i + 1;
    if (targetSet && !targetSet.has(pageNum)) continue;

    const page = pages[i];
    const box = getEffectiveBox(page);
    const pageRot = normalizeRotation(page.getRotation().angle);
    const { vw, vh } = getVisualDimensions(box, pageRot);

    if (options.kind === 'text' && font) {
      const color = parseHexColor(options.colorHex);
      const fontSize = Math.max(10, Math.min(144, options.fontSize || 42));
      const text = options.text.trim();

      if (options.layout === 'tile') {
        const cols = 3;
        const rows = 4;
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            const cx = ((c + 0.5) / cols) * vw;
            const cy = ((r + 0.5) / rows) * vh;
            drawRotatedCenteredText(
              page,
              text,
              font,
              fontSize,
              color,
              opacity,
              box,
              pageRot,
              cx,
              cy,
              angle,
            );
          }
        }
      } else {
        drawRotatedCenteredText(
          page,
          text,
          font,
          fontSize,
          color,
          opacity,
          box,
          pageRot,
          vw / 2,
          vh / 2,
          angle,
        );
      }
    } else if (options.kind === 'image' && embeddedImg) {
      const ratio = Math.max(10, Math.min(95, options.scalePercent || 40)) / 100;
      const baseW = vw * ratio;
      const aspect = embeddedImg.height / Math.max(1, embeddedImg.width);
      const drawW = options.layout === 'tile' ? baseW * 0.45 : baseW;
      const drawH = drawW * aspect;

      if (options.layout === 'tile') {
        const cols = 3;
        const rows = 3;
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            const cx = ((c + 0.5) / cols) * vw;
            const cy = ((r + 0.5) / rows) * vh;
            drawRotatedCenteredImage(
              page,
              embeddedImg,
              drawW,
              drawH,
              opacity,
              box,
              pageRot,
              cx,
              cy,
              angle,
            );
          }
        }
      } else {
        drawRotatedCenteredImage(
          page,
          embeddedImg,
          drawW,
          drawH,
          opacity,
          box,
          pageRot,
          vw / 2,
          vh / 2,
          angle,
        );
      }
    }

    watermarkedCount += 1;
    if (i === pages.length - 1 || i % 6 === 0) {
      onProgress?.({
        percent: Math.round(28 + ((i + 1) / pages.length) * 60),
        label: `正在套用浮水印 (${i + 1} / ${pages.length})...`,
      });
    }
  }

  onProgress?.({ percent: 93, label: '正在封裝加上浮水印後的 PDF...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '浮水印套用完成' });
  return { bytes, pageCount: pages.length, watermarkedCount };
}
