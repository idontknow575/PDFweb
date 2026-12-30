import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { PdfAppError } from '../types/pdf';
import { needsUnicodeFont } from './font-loader';
import { classifyPdfError, hasPdfHeader } from './pdf-validation';
import type { ProgressCallback } from './page-ops';

export interface OcrLineBox {
  text: string;
  /** 正規化視覺座標 [0..1]（由左至右、由上至下） */
  x0Ratio: number;
  y0Ratio: number;
  x1Ratio: number;
  y1Ratio: number;
}

export interface OcrPageData {
  pageNumber: number; // 1-based
  imageBytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  visualWidthPt: number;
  visualHeightPt: number;
  lines: OcrLineBox[];
}

export interface OcrPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  ocrPagesCount: number;
  recognizedLineCount: number;
}

export function ocrPagesNeedUnicodeFont(pages: OcrPageData[]): boolean {
  for (const p of pages) {
    for (const line of p.lines) {
      if (needsUnicodeFont(line.text)) return true;
    }
  }
  return false;
}

function normalizeRotation(angle: number): 0 | 90 | 180 | 270 {
  const norm = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  if (norm === 90 || norm === 180 || norm === 270) return norm;
  return 0;
}

/**
 * 去除字型不支援的控制字元，避免 pdf-lib 編碼失敗
 */
function sanitizeOcrLineText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 組裝雙層可搜尋 PDF：
 * - 經 OCR 辨識的頁面：底層嵌入原頁影像，上層於對應座標疊加透明（opacity: 0）可選取／可搜尋文字層
 * - 未選入頁碼範圍的其他頁面：完整保留原頁內容與旋轉方向
 */
export async function buildSearchableOcrPdf(
  input: { name: string; bytes: Uint8Array },
  ocrPages: OcrPageData[],
  options: { fontBytes?: Uint8Array } = {},
  onProgress?: ProgressCallback,
): Promise<OcrPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
      fileName: input.name,
    });
  }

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
      message: `「${input.name}」設有密碼保護，無法直接進行 OCR 辨識。`,
      suggestion: '請先使用「解除密碼」移除密碼後再執行。',
      fileName: input.name,
    });
  }

  const totalPages = srcDoc.getPageCount();
  const ocrMap = new Map<number, OcrPageData>();
  for (const p of ocrPages) {
    ocrMap.set(p.pageNumber, p);
  }

  onProgress?.({ percent: 12, label: '正在建立雙層可搜尋 PDF...' });
  const outDoc = await PDFDocument.create();

  let unicodeFont: PDFFont | null = null;
  let asciiFont: PDFFont | null = null;

  if (ocrPagesNeedUnicodeFont(ocrPages)) {
    if (!options.fontBytes) {
      throw new PdfAppError({
        code: 'UNKNOWN_ERROR',
        title: '缺少中文字型資料',
        message: '辨識結果包含繁體中文，但尚未載入思源黑體。',
        suggestion: '請重新整理頁面後再試一次。',
      });
    }
    onProgress?.({ percent: 24, label: '正在嵌入思源黑體透明文字層...' });
    outDoc.registerFontkit(fontkit);
    unicodeFont = await outDoc.embedFont(options.fontBytes, { subset: true });
  }

  let recognizedLineCount = 0;

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    const ocrPage = ocrMap.get(pageNum);
    onProgress?.({
      percent: Math.round(28 + (pageNum / totalPages) * 62),
      label: `正在封裝第 ${pageNum} / ${totalPages} 頁...`,
    });

    if (!ocrPage) {
      const [copied] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
      const srcAngle = normalizeRotation(srcDoc.getPage(pageNum - 1).getRotation().angle);
      if (srcAngle !== 0) {
        copied.setRotation(degrees(srcAngle));
      }
      outDoc.addPage(copied);
      continue;
    }

    const w = Math.max(1, ocrPage.visualWidthPt);
    const h = Math.max(1, ocrPage.visualHeightPt);
    const page = outDoc.addPage([w, h]);

    // 1. 底層：原頁點陣影像
    const embeddedImg =
      ocrPage.mimeType === 'image/png'
        ? await outDoc.embedPng(ocrPage.imageBytes)
        : await outDoc.embedJpg(ocrPage.imageBytes);
    page.drawImage(embeddedImg, { x: 0, y: 0, width: w, height: h });

    // 2. 上層：對應位置之透明可選取文字層（opacity: 0）
    for (const line of ocrPage.lines) {
      const clean = sanitizeOcrLineText(line.text);
      if (!clean) continue;

      let font: PDFFont;
      if (needsUnicodeFont(clean)) {
        if (!unicodeFont) continue;
        font = unicodeFont;
      } else {
        if (!asciiFont) asciiFont = await outDoc.embedFont(StandardFonts.Helvetica);
        font = asciiFont;
      }

      const boxW = Math.max(4, (line.x1Ratio - line.x0Ratio) * w);
      const boxH = Math.max(6, (line.y1Ratio - line.y0Ratio) * h);
      let fontSize = Math.max(6, Math.min(72, boxH * 0.84));

      // 若估算文字寬度大幅超出框寬，適度縮小字級以維持選取範圍貼合
      try {
        const measuredW = font.widthOfTextAtSize(clean, fontSize);
        if (measuredW > boxW * 1.15 && measuredW > 0) {
          fontSize = Math.max(5, fontSize * (boxW / measuredW));
        }
      } catch {
        // 個別字元若不在字型集內則略過該行，避免中斷整份文件
        continue;
      }

      const x = Math.max(0, Math.min(w - 2, line.x0Ratio * w));
      // PDF 座標原點在左下角，基線約在框底略上方
      const y = Math.max(1, Math.min(h - fontSize, h - line.y1Ratio * h + boxH * 0.12));

      try {
        page.drawText(clean, {
          x,
          y,
          size: fontSize,
          font,
          color: rgb(0, 0, 0),
          opacity: 0,
        });
        recognizedLineCount += 1;
      } catch {
        // 容錯略過少數罕見無法編碼的特殊符號
      }
    }
  }

  onProgress?.({ percent: 94, label: '正在產生雙層可搜尋 PDF...' });
  const bytes = await outDoc.save();
  onProgress?.({ percent: 100, label: 'OCR 辨識完成' });

  return {
    bytes,
    pageCount: totalPages,
    ocrPagesCount: ocrMap.size,
    recognizedLineCount,
  };
}
