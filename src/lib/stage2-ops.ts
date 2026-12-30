import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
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

// =========================
// 共用工具函式
// =========================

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

async function loadValidatedPdf(
  bytes: Uint8Array,
  fileName: string,
  preserveXFA = false,
): Promise<PDFDocument> {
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
      preserveXFA,
    });
  } catch (err) {
    throw classifyPdfError(err, fileName);
  }

  if (doc.isEncrypted) {
    throw new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: '檔案已加密保護',
      message: `「${fileName}」設有密碼保護，無法直接處理。`,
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

// =========================
// 1. JPG/PNG 轉 PDF (Images to PDF)
// =========================

export type ImagePageSize = 'fit' | 'a4' | 'letter';
export type ImageOrientation = 'auto' | 'portrait' | 'landscape';
export type ImageMarginPreset = 'none' | 'small' | 'medium' | 'large';

export interface ImageToPdfInput {
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
}

export interface ImagesToPdfOptions {
  pageSize: ImagePageSize;
  orientation: ImageOrientation;
  margin: ImageMarginPreset;
}

export interface ImagesToPdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

const PAPER_SIZES_PT: Record<'a4' | 'letter', { w: number; h: number }> = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
};

const MARGIN_PT: Record<ImageMarginPreset, number> = {
  none: 0,
  small: 18,
  medium: 36,
  large: 54,
};

export async function imagesToPdf(
  images: ImageToPdfInput[],
  options: ImagesToPdfOptions,
  onProgress?: ProgressCallback,
): Promise<ImagesToPdfResult> {
  if (!images || images.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未加入圖片',
      message: '請至少選擇一張 JPG、PNG 或 WebP 圖片。',
      suggestion: '拖曳圖片或點選「選擇圖片檔案」加入清單。',
    });
  }

  const doc = await PDFDocument.create();
  const margin = options.pageSize === 'fit' ? 0 : MARGIN_PT[options.margin] ?? 0;

  for (let i = 0; i < images.length; i += 1) {
    const item = images[i];
    onProgress?.({
      percent: Math.round(((i + 0.3) / images.length) * 85),
      label: `正在嵌入第 ${i + 1} / ${images.length} 張圖片：${item.name}`,
    });

    let embedded: PDFImage;
    try {
      embedded =
        item.mimeType === 'image/png'
          ? await doc.embedPng(item.bytes)
          : await doc.embedJpg(item.bytes);
    } catch (err) {
      throw new PdfAppError({
        code: 'CORRUPTED_PDF',
        title: '圖片無法嵌入 PDF',
        message: `「${item.name}」的圖片資料可能已損毀或格式不符。`,
        suggestion: '請確認原圖可正常開啟，或重新另存為 JPG／PNG 後再試。',
        fileName: item.name,
        cause: err,
      });
    }

    const imgW = embedded.width;
    const imgH = embedded.height;

    if (options.pageSize === 'fit') {
      // 以 72/96 (0.75) 比例維持自然尺寸，無白邊
      const pageW = Math.max(1, imgW * 0.75);
      const pageH = Math.max(1, imgH * 0.75);
      const page = doc.addPage([pageW, pageH]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pageW,
        height: pageH,
      });
    } else {
      const base = PAPER_SIZES_PT[options.pageSize];
      const useLandscape =
        options.orientation === 'landscape' ||
        (options.orientation === 'auto' && imgW > imgH);
      const pageW = useLandscape ? base.h : base.w;
      const pageH = useLandscape ? base.w : base.h;
      const page = doc.addPage([pageW, pageH]);

      const maxW = Math.max(10, pageW - margin * 2);
      const maxH = Math.max(10, pageH - margin * 2);
      const scale = Math.min(maxW / imgW, maxH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const x = (pageW - drawW) / 2;
      const y = (pageH - drawH) / 2;

      page.drawImage(embedded, {
        x,
        y,
        width: drawW,
        height: drawH,
      });
    }
  }

  onProgress?.({ percent: 92, label: '正在封裝 PDF 檔案...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '轉換完成' });

  return { bytes, pageCount: images.length };
}

// =========================
// 2. 簽名 PDF (Sign PDF — supports rotated pages 0/90/180/270)
// =========================

export interface SignatureImageAsset {
  id: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface SignaturePlacement {
  assetId: string;
  pageNumber: number; // 1-based; 0 = 全部頁面
  // 相對於視覺頁面的正規化座標（原點在視覺左上角，值域 0..1）
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
  /** 選用：附加於簽名正下方的簽署日期文字（民國年或西元年） */
  dateText?: string;
}

export function signPlacementsNeedUnicodeFont(placements: SignaturePlacement[]): boolean {
  return placements.some((p) => Boolean(p.dateText && needsUnicodeFont(p.dateText)));
}

export interface SignPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  signedPagesCount: number;
  totalSignaturesPlaced: number;
}

/**
 * 將視覺左上角正規化座標 (xRatio, yRatio, widthRatio, heightRatio) 精準映射至任意旋轉頁面（0/90/180/270）
 */
export function computeRotatedImageDrawParams(
  box: { x: number; y: number; width: number; height: number },
  rotation: 0 | 90 | 180 | 270,
  placement: Pick<SignaturePlacement, 'xRatio' | 'yRatio' | 'widthRatio' | 'heightRatio'>,
): { x: number; y: number; width: number; height: number; rotateDeg: number } {
  const { vw, vh } = getVisualDimensions(box, rotation);
  const drawW = Math.max(4, placement.widthRatio * vw);
  const drawH = Math.max(4, placement.heightRatio * vh);
  const vxLeft = placement.xRatio * vw;
  const vyBottom = vh - (placement.yRatio * vh + drawH);

  if (rotation === 90) {
    return {
      x: box.x + vyBottom,
      y: box.y + box.height - vxLeft,
      width: drawW,
      height: drawH,
      rotateDeg: -90,
    };
  }
  if (rotation === 180) {
    return {
      x: box.x + box.width - vxLeft,
      y: box.y + box.height - vyBottom,
      width: drawW,
      height: drawH,
      rotateDeg: 180,
    };
  }
  if (rotation === 270) {
    return {
      x: box.x + box.width - vyBottom,
      y: box.y + vxLeft,
      width: drawW,
      height: drawH,
      rotateDeg: 90,
    };
  }
  return {
    x: box.x + vxLeft,
    y: box.y + vyBottom,
    width: drawW,
    height: drawH,
    rotateDeg: 0,
  };
}

export async function signPdf(
  input: { name: string; bytes: Uint8Array },
  assets: SignatureImageAsset[],
  placements: SignaturePlacement[],
  onProgress?: ProgressCallback,
  options: { fontBytes?: Uint8Array } = {},
): Promise<SignPdfResult> {
  if (!placements || placements.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未放置任何簽名',
      message: '請先建立手寫簽名或上傳簽名圖檔，並放置到頁面上。',
      suggestion: '建立簽名後點選「放置到頁面」，再拖曳調整位置與大小。',
    });
  }

  onProgress?.({ percent: 10, label: `正在讀取「${input.name}」...` });
  const doc = await loadValidatedPdf(input.bytes, input.name);
  const pages = doc.getPages();

  let unicodeFont: PDFFont | null = null;
  let asciiFont: PDFFont | null = null;
  if (signPlacementsNeedUnicodeFont(placements)) {
    if (!options.fontBytes) {
      throw new PdfAppError({
        code: 'UNKNOWN_ERROR',
        title: '缺少中文字型資料',
        message: '簽署日期包含繁體中文，但尚未載入思源黑體字型。',
        suggestion: '請重新整理頁面後再試一次。',
      });
    }
    doc.registerFontkit(fontkit);
    unicodeFont = await doc.embedFont(options.fontBytes, { subset: true });
  }

  // 去重嵌入每個簽名圖檔，避免套用到多頁時檔案體積暴增
  const embeddedMap = new Map<string, PDFImage>();
  for (const asset of assets) {
    if (!placements.some((p) => p.assetId === asset.id)) continue;
    try {
      const img =
        asset.mimeType === 'image/png'
          ? await doc.embedPng(asset.bytes)
          : await doc.embedJpg(asset.bytes);
      embeddedMap.set(asset.id, img);
    } catch (err) {
      throw new PdfAppError({
        code: 'CORRUPTED_PDF',
        title: '簽名圖檔無法讀取',
        message: '無法解析簽名圖片資料（僅支援 PNG 或 JPG）。',
        suggestion: '請重新繪製或選擇有效的簽名圖片。',
        cause: err,
      });
    }
  }

  const signedPageIndices = new Set<number>();
  let totalSignaturesPlaced = 0;

  for (let i = 0; i < placements.length; i += 1) {
    const p = placements[i];
    const img = embeddedMap.get(p.assetId);
    if (!img) continue;

    const targetIndices: number[] = [];
    if (p.pageNumber === 0) {
      for (let idx = 0; idx < pages.length; idx += 1) targetIndices.push(idx);
    } else if (p.pageNumber >= 1 && p.pageNumber <= pages.length) {
      targetIndices.push(p.pageNumber - 1);
    }

    for (const pageIdx of targetIndices) {
      const page = pages[pageIdx];
      const box = getEffectiveBox(page);
      const rotation = normalizeRotation(page.getRotation().angle);
      const params = computeRotatedImageDrawParams(box, rotation, p);

      page.drawImage(img, {
        x: params.x,
        y: params.y,
        width: params.width,
        height: params.height,
        rotate: degrees(params.rotateDeg),
      });

      const dateText = p.dateText?.trim();
      if (dateText) {
        let font: PDFFont;
        if (needsUnicodeFont(dateText)) {
          font = unicodeFont!;
        } else {
          if (!asciiFont) asciiFont = await doc.embedFont(StandardFonts.Helvetica);
          font = asciiFont;
        }
        const { vw, vh } = getVisualDimensions(box, rotation);
        const dateSize = Math.max(8, Math.min(13, params.height * 0.28));
        const vxLeft = p.xRatio * vw;
        const vyBottom = vh - (p.yRatio * vh + params.height);
        const vyDate = Math.max(4, vyBottom - dateSize - 3);

        let dx = box.x + vxLeft;
        let dy = box.y + vyDate;
        let dRot = 0;
        if (rotation === 90) {
          dx = box.x + vyDate;
          dy = box.y + box.height - vxLeft;
          dRot = -90;
        } else if (rotation === 180) {
          dx = box.x + box.width - vxLeft;
          dy = box.y + box.height - vyDate;
          dRot = 180;
        } else if (rotation === 270) {
          dx = box.x + box.width - vyDate;
          dy = box.y + vxLeft;
          dRot = 90;
        }

        page.drawText(dateText, {
          x: dx,
          y: dy,
          size: dateSize,
          font,
          color: rgb(0.16, 0.2, 0.24),
          rotate: degrees(dRot),
        });
      }

      signedPageIndices.add(pageIdx);
      totalSignaturesPlaced += 1;
    }

    onProgress?.({
      percent: Math.round(20 + ((i + 1) / placements.length) * 68),
      label: `正在寫入簽名 (${i + 1} / ${placements.length})...`,
    });
  }

  onProgress?.({ percent: 92, label: '正在封裝簽署後的 PDF...' });
  const bytes = await doc.save();
  onProgress?.({ percent: 100, label: '簽名完成' });

  return {
    bytes,
    pageCount: pages.length,
    signedPagesCount: signedPageIndices.size,
    totalSignaturesPlaced,
  };
}

// =========================
// 3. 表單填寫 (AcroForm inspect, fill, Unicode appearance, flatten, XFA detect)
// =========================

export type FormFieldKind = 'text' | 'checkbox' | 'radio' | 'dropdown';

export interface FormFieldDescriptor {
  name: string;
  kind: FormFieldKind;
  readOnly: boolean;
  value: string;
  checked?: boolean;
  options?: string[];
  multiline?: boolean;
  maxLength?: number;
}

export interface InspectFormResult {
  pageCount: number;
  hasXfa: boolean;
  fields: FormFieldDescriptor[];
}

export async function inspectFormFields(input: {
  name: string;
  bytes: Uint8Array;
}): Promise<InspectFormResult> {
  // 務必加上 preserveXFA: true，否則 getForm() 會自動移除 XFA 導致無法偵測
  const doc = await loadValidatedPdf(input.bytes, input.name, true);
  const pageCount = doc.getPageCount();
  const form = doc.getForm();
  const hasXfa = form.hasXFA();

  if (hasXfa) {
    return { pageCount, hasXfa: true, fields: [] };
  }

  const rawFields = form.getFields();
  const fields: FormFieldDescriptor[] = [];

  for (const field of rawFields) {
    const name = field.getName();
    const readOnly = field.isReadOnly();

    if (field instanceof PDFTextField) {
      fields.push({
        name,
        kind: 'text',
        readOnly,
        value: field.getText() ?? '',
        multiline: field.isMultiline(),
        maxLength: field.getMaxLength(),
      });
    } else if (field instanceof PDFCheckBox) {
      fields.push({
        name,
        kind: 'checkbox',
        readOnly,
        value: field.isChecked() ? 'true' : 'false',
        checked: field.isChecked(),
      });
    } else if (field instanceof PDFRadioGroup) {
      fields.push({
        name,
        kind: 'radio',
        readOnly,
        value: field.getSelected() ?? '',
        options: field.getOptions(),
      });
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      const selected = field.getSelected();
      fields.push({
        name,
        kind: 'dropdown',
        readOnly,
        value: selected[0] ?? '',
        options: field.getOptions(),
      });
    }
  }

  return { pageCount, hasXfa: false, fields };
}

export interface FormFieldUpdate {
  name: string;
  kind: FormFieldKind;
  value?: string;
  checked?: boolean;
}

export interface FillFormOptions {
  flatten: boolean;
  fontBytes?: Uint8Array;
}

export interface FillFormResult {
  bytes: Uint8Array;
  pageCount: number;
  updatedCount: number;
  flattened: boolean;
}

export function formUpdatesNeedUnicodeFont(updates: FormFieldUpdate[]): boolean {
  for (const u of updates) {
    if (u.value && needsUnicodeFont(u.value)) {
      return true;
    }
  }
  return false;
}

export async function fillFormPdf(
  input: { name: string; bytes: Uint8Array },
  updates: FormFieldUpdate[],
  options: FillFormOptions,
  onProgress?: ProgressCallback,
): Promise<FillFormResult> {
  onProgress?.({ percent: 12, label: `正在讀取表單「${input.name}」...` });
  const doc = await loadValidatedPdf(input.bytes, input.name, true);
  const form = doc.getForm();

  if (form.hasXFA()) {
    throw new PdfAppError({
      code: 'UNKNOWN_ERROR',
      title: '不支援動態 XFA 表單',
      message: '此為動態 XFA 表單，瀏覽器無法直接編輯。',
      suggestion: '建議使用 Adobe Acrobat Reader 開啟填寫，或另存為一般靜態 PDF 後再使用本工具。',
      fileName: input.name,
    });
  }

  let updatedCount = 0;
  let requiresUnicode = false;

  for (const upd of updates) {
    const field = form.getFieldMaybe(upd.name);
    if (!field || field.isReadOnly()) continue;

    if (field instanceof PDFTextField && upd.kind === 'text') {
      const nextVal = upd.value ?? '';
      field.setText(nextVal);
      if (needsUnicodeFont(nextVal)) requiresUnicode = true;
      updatedCount += 1;
    } else if (field instanceof PDFCheckBox && upd.kind === 'checkbox') {
      if (upd.checked) {
        field.check();
      } else {
        field.uncheck();
      }
      updatedCount += 1;
    } else if (field instanceof PDFRadioGroup && upd.kind === 'radio') {
      if (upd.value) {
        field.select(upd.value);
      } else {
        field.clear();
      }
      updatedCount += 1;
    } else if (
      (field instanceof PDFDropdown || field instanceof PDFOptionList) &&
      upd.kind === 'dropdown'
    ) {
      if (upd.value) {
        field.select(upd.value);
        if (needsUnicodeFont(upd.value)) requiresUnicode = true;
      } else {
        field.clear();
      }
      updatedCount += 1;
    }
  }

  // 也檢查表單原本就已存在的欄位值是否含中文（避免 updateFieldAppearances 使用 WinAnsi 拋錯）
  if (!requiresUnicode) {
    for (const f of form.getFields()) {
      if (f instanceof PDFTextField) {
        const t = f.getText();
        if (t && needsUnicodeFont(t)) {
          requiresUnicode = true;
          break;
        }
      } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
        if (f.getSelected().some((s) => needsUnicodeFont(s))) {
          requiresUnicode = true;
          break;
        }
      }
    }
  }

  onProgress?.({ percent: 55, label: '正在更新表單欄位外觀...' });
  if (requiresUnicode) {
    if (!options.fontBytes) {
      throw new PdfAppError({
        code: 'UNKNOWN_ERROR',
        title: '缺少中文字型資料',
        message: '表單欄位包含繁體中文或非英數字元，但尚未載入思源黑體。',
        suggestion: '請重新整理頁面後再試一次。',
      });
    }
    doc.registerFontkit(fontkit);
    const notoFont = await doc.embedFont(options.fontBytes, { subset: true });
    form.updateFieldAppearances(notoFont);
  } else {
    form.updateFieldAppearances();
  }

  if (options.flatten) {
    onProgress?.({ percent: 78, label: '正在將表單固定為不可編輯...' });
    form.flatten({ updateFieldAppearances: false });
  }

  onProgress?.({ percent: 92, label: '正在封裝填寫後的 PDF...' });
  const bytes = await doc.save({ updateFieldAppearances: false });
  onProgress?.({ percent: 100, label: '表單儲存完成' });

  return {
    bytes,
    pageCount: doc.getPageCount(),
    updatedCount,
    flattened: options.flatten,
  };
}
