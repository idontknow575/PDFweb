import * as pdfjsLib from 'pdfjs-dist';
import type { DocumentInitParameters, PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { classifyPdfError, hasPdfHeader } from './pdf-validation';
import { PdfAppError } from '../types/pdf';

function getPdfjsBaseUrl(): string {
  return new URL('/vendor/pdfjs/', window.location.origin).href;
}

let workerConfigured = false;

function ensureWorkerConfigured(): void {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = `${getPdfjsBaseUrl()}pdf.worker.min.mjs`;
  workerConfigured = true;
}

/**
 * 以嚴格本機自託管設定開啟 PDF：
 * - 所有 worker / cmaps / standard_fonts / iccs / wasm 皆指向本站
 * - 不載入 pdf.sandbox / quickjs，不啟用 XFA，不執行 PDF 內嵌 JavaScript
 * - 自動複製 Uint8Array，避免 buffer 被轉移至 Worker 後遭到 detach
 */
export async function openPdfDocument(
  bytes: Uint8Array,
  fileName?: string,
): Promise<{ doc: PDFDocumentProxy; destroy: () => Promise<void> }> {
  if (!hasPdfHeader(bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `${fileName ? `「${fileName}」` : '您選擇的檔案'}的內容開頭不是 PDF 格式，即使副檔名為 .pdf 也無法開啟。`,
      suggestion: '請確認是否誤選了圖片、Word 或其他格式的檔案，並重新選擇正確的 PDF。',
      fileName,
    });
  }

  ensureWorkerConfigured();
  const baseUrl = getPdfjsBaseUrl();

  const params: DocumentInitParameters = {
    data: bytes.slice(),
    cMapUrl: `${baseUrl}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${baseUrl}standard_fonts/`,
    iccUrl: `${baseUrl}iccs/`,
    wasmUrl: `${baseUrl}wasm/`,
    useSystemFonts: false,
    enableXfa: false,
    disableWorkerRendering: true,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  };

  const loadingTask = pdfjsLib.getDocument(params);
  try {
    const doc = await loadingTask.promise;
    return {
      doc,
      destroy: async () => {
        try {
          await loadingTask.destroy();
        } catch {
          // 忽略重複釋放
        }
      },
    };
  } catch (err) {
    try {
      await loadingTask.destroy();
    } catch {
      // 忽略清理失敗
    }
    throw classifyPdfError(err, fileName);
  }
}

export interface PdfInspectionResult {
  pageCount: number;
  firstPageRotation: number;
  hasRotatedPages: boolean;
  previewBlobUrl: string | null;
}

async function renderPageToBlobUrl(
  doc: PDFDocumentProxy,
  pageNumber: number,
  targetWidth = 140,
): Promise<string | null> {
  const page = await doc.getPage(pageNumber);
  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, Math.max(0.2, targetWidth / Math.max(1, baseViewport.width)));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), 'image/png'),
    );
    canvas.width = 0;
    canvas.height = 0;

    return blob ? URL.createObjectURL(blob) : null;
  } finally {
    page.cleanup();
  }
}

/**
 * 檢視 PDF 基本資訊並產生第 1 頁縮圖（自動套用頁面旋轉角度）
 */
export async function inspectPdfForPreview(
  bytes: Uint8Array,
  fileName: string,
): Promise<PdfInspectionResult> {
  const { doc, destroy } = await openPdfDocument(bytes, fileName);
  try {
    const pageCount = doc.numPages;
    if (pageCount < 1) {
      throw new PdfAppError({
        code: 'CORRUPTED_PDF',
        title: 'PDF 沒有任何頁面',
        message: `「${fileName}」不含可讀取的頁面。`,
        suggestion: '請確認原檔內容正常，或重新匯出後再試一次。',
        fileName,
      });
    }

    const firstPage = await doc.getPage(1);
    const firstPageRotation = ((firstPage.rotate % 360) + 360) % 360;
    firstPage.cleanup();

    // 檢查前 20 頁是否有旋轉頁，提醒使用者本工具會保留原始方向
    let hasRotatedPages = firstPageRotation !== 0;
    const scanLimit = Math.min(pageCount, 20);
    for (let i = 2; i <= scanLimit && !hasRotatedPages; i += 1) {
      const p = await doc.getPage(i);
      if (((p.rotate % 360) + 360) % 360 !== 0) {
        hasRotatedPages = true;
      }
      p.cleanup();
    }

    const previewBlobUrl = await renderPageToBlobUrl(doc, 1, 140);

    return {
      pageCount,
      firstPageRotation,
      hasRotatedPages,
      previewBlobUrl,
    };
  } finally {
    await destroy();
  }
}

export interface PageThumbnailItem {
  pageNumber: number;
  rotation: number;
  blobUrl: string;
}

/**
 * 產生合併結果前幾頁的縮圖預覽
 */
export async function renderPreviewStrip(
  bytes: Uint8Array,
  maxPages = 6,
  targetWidth = 128,
): Promise<PageThumbnailItem[]> {
  const { doc, destroy } = await openPdfDocument(bytes, '合併結果.pdf');
  const results: PageThumbnailItem[] = [];
  try {
    const count = Math.min(doc.numPages, maxPages);
    for (let pageNum = 1; pageNum <= count; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const rotation = ((page.rotate % 360) + 360) % 360;
      page.cleanup();
      const blobUrl = await renderPageToBlobUrl(doc, pageNum, targetWidth);
      if (blobUrl) {
        results.push({ pageNumber: pageNum, rotation, blobUrl });
      }
    }
    return results;
  } catch (err) {
    for (const item of results) {
      URL.revokeObjectURL(item.blobUrl);
    }
    throw err;
  } finally {
    await destroy();
  }
}
