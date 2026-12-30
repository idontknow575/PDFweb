import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import {
  PdfAppError,
  type MergePdfResult,
  type MergeProgress,
  type MergeSourceInput,
} from '../types/pdf';
import { classifyPdfError, hasPdfHeader } from './pdf-validation';

export interface MergePdfOptions {
  onProgress?: (progress: MergeProgress) => void;
}

/**
 * 將多份 PDF 在瀏覽器記憶體內依序合併為單一 PDF：
 * - 逐一驗證 `%PDF-` 標頭，避免誤收非 PDF 檔
 * - 遇到加密檔或損壞檔會回報確切檔名與白話中文處理建議
 * - 保留每一頁原始的尺寸與 `/Rotate` 旋轉角度
 */
export async function mergePdfFiles(
  inputs: MergeSourceInput[],
  options: MergePdfOptions = {},
): Promise<MergePdfResult> {
  if (!inputs || inputs.length < 2) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '至少需要 2 個 PDF 檔案',
      message: '請加入至少 2 份有效的 PDF 檔案，才能進行合併。',
      suggestion: '您可以拖曳更多檔案到上方區域，或點選「加入更多檔案」。',
    });
  }

  for (const input of inputs) {
    if (!hasPdfHeader(input.bytes)) {
      throw new PdfAppError({
        code: 'NOT_A_PDF',
        title: '包含非 PDF 格式的檔案',
        message: `「${input.name}」的內容不是有效的 PDF 檔案。`,
        suggestion: '請將該檔案從清單移除後再重新合併。',
        fileName: input.name,
      });
    }
  }

  const mergedDoc = await PDFDocument.create();
  let totalPages = 0;
  let rotatedPageCount = 0;
  const totalFiles = inputs.length;

  for (let i = 0; i < totalFiles; i += 1) {
    const input = inputs[i];
    options.onProgress?.({
      phase: 'reading',
      currentIndex: i + 1,
      totalFiles,
      currentFileName: input.name,
      percent: Math.round((i / totalFiles) * 85),
    });

    let srcDoc: PDFDocument;
    try {
      srcDoc = await PDFDocument.load(input.bytes, {
        ignoreEncryption: false,
        updateMetadata: false,
      });
    } catch (err) {
      throw classifyPdfError(err, input.name);
    }

    if (srcDoc.isEncrypted) {
      throw new PdfAppError({
        code: 'ENCRYPTED_PDF',
        title: '檔案已加密保護',
        message: `「${input.name}」設有密碼保護，無法直接合併。`,
        suggestion: '請先解除此檔案的密碼保護，再重新加入合併清單。',
        fileName: input.name,
      });
    }

    let srcPageCount: number;
    try {
      srcPageCount = srcDoc.getPageCount();
    } catch (err) {
      throw classifyPdfError(err, input.name);
    }
    if (srcPageCount === 0) {
      throw new PdfAppError({
        code: 'CORRUPTED_PDF',
        title: 'PDF 沒有任何頁面',
        message: `「${input.name}」不含任何頁面，無法合併。`,
        suggestion: '請移除此檔案或確認原檔是否正常。',
        fileName: input.name,
      });
    }

    options.onProgress?.({
      phase: 'merging',
      currentIndex: i + 1,
      totalFiles,
      currentFileName: input.name,
      percent: Math.round(((i + 0.5) / totalFiles) * 85),
    });

    try {
      const pageIndices = srcDoc.getPageIndices();
      const copiedPages = await mergedDoc.copyPages(srcDoc, pageIndices);
      for (let p = 0; p < copiedPages.length; p += 1) {
        const srcPage = srcDoc.getPage(p);
        const copied = copiedPages[p];
        const rawAngle = ((srcPage.getRotation().angle % 360) + 360) % 360;
        if (rawAngle !== 0) {
          rotatedPageCount += 1;
          copied.setRotation(degrees(rawAngle));
        }
        mergedDoc.addPage(copied);
        totalPages += 1;
      }
    } catch (err) {
      throw classifyPdfError(err, input.name);
    }
  }

  options.onProgress?.({
    phase: 'saving',
    currentIndex: totalFiles,
    totalFiles,
    currentFileName: '正在封裝合併後的 PDF...',
    percent: 92,
  });

  let bytes: Uint8Array;
  try {
    bytes = await mergedDoc.save();
  } catch (err) {
    throw classifyPdfError(err, '合併輸出檔');
  }

  options.onProgress?.({
    phase: 'saving',
    currentIndex: totalFiles,
    totalFiles,
    currentFileName: '合併完成',
    percent: 100,
  });

  return {
    bytes,
    pageCount: totalPages,
    sourceCount: totalFiles,
    rotatedPageCount,
  };
}
