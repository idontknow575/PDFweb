import { UI_COPY } from '../content/ui-copy';
import { PdfAppError } from '../types/pdf';

// 單一檔案超過 100 MB 或總量超過 200 MB 時提醒使用者注意瀏覽器記憶體
export const SINGLE_FILE_WARN_BYTES = 100 * 1024 * 1024;
export const TOTAL_FILES_WARN_BYTES = 200 * 1024 * 1024;

/**
 * 檢查二進位內容前 1024 位元組是否包含 PDF 檔案標頭 `%PDF-`
 */
export function hasPdfHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 5) return false;
  const searchLimit = Math.min(bytes.length - 4, 1024);
  for (let i = 0; i < searchLimit; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 保留繁體中文與常見合法字元，移除各作業系統禁止的檔名字元，並確保結尾為 .pdf
 */
export function sanitizeOutputFilename(rawName: string, fallback = '合併結果.pdf'): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\.+$/g, '')
    .trim();

  if (!cleaned) {
    return fallback;
  }

  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 將底層程式庫例外轉為白話繁體中文錯誤，清楚說明「發生什麼事」與「可以怎麼做」
 */
export function classifyPdfError(err: unknown, fileName?: string): PdfAppError {
  if (err instanceof PdfAppError) {
    return err;
  }

  const label = fileName ? `「${fileName}」` : UI_COPY.errors.defaultFileLabel;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  const lower = `${name} ${rawMessage}`.toLowerCase();

  if (
    lower.includes('encrypted') ||
    lower.includes('password') ||
    name === 'PasswordException' ||
    name === 'EncryptedPDFError'
  ) {
    return new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: UI_COPY.errors.encrypted.title,
      message: UI_COPY.errors.encrypted.message(label),
      suggestion: UI_COPY.errors.encrypted.suggestion,
      fileName,
      cause: err,
    });
  }

  if (
    lower.includes('out of memory') ||
    lower.includes('allocation failed') ||
    lower.includes('array buffer allocation') ||
    lower.includes('maximum call stack') ||
    err instanceof RangeError
  ) {
    return new PdfAppError({
      code: 'MEMORY_LIMIT',
      title: UI_COPY.errors.memoryLimit.title,
      message: UI_COPY.errors.memoryLimit.message(label),
      suggestion: UI_COPY.errors.memoryLimit.suggestion,
      fileName,
      cause: err,
    });
  }

  if (
    lower.includes('no pdf header') ||
    lower.includes('invalid pdf') ||
    lower.includes('failed to parse') ||
    lower.includes('expected instance of pdf') ||
    lower.includes('xref') ||
    lower.includes('trailer') ||
    lower.includes('startxref') ||
    lower.includes('unexpected end') ||
    lower.includes('corrupt') ||
    name === 'InvalidPDFException'
  ) {
    return new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: UI_COPY.errors.corrupted.title,
      message: UI_COPY.errors.corrupted.message(label),
      suggestion: UI_COPY.errors.corrupted.suggestion,
      fileName,
      cause: err,
    });
  }

  return new PdfAppError({
    code: 'UNKNOWN_ERROR',
    title: UI_COPY.errors.unknown.title,
    message: UI_COPY.errors.unknown.message(label),
    suggestion: UI_COPY.errors.unknown.suggestion,
    fileName,
    cause: err,
  });
}
