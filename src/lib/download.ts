import { sanitizeOutputFilename } from './pdf-validation';

export type DownloadMimeType = 'application/pdf' | 'application/zip' | 'image/jpeg';

function sanitizeWithExtension(rawName: string, ext: string, fallback: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\.+$/g, '')
    .trim();

  if (!cleaned) {
    return fallback;
  }

  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

export function sanitizeZipFilename(rawName: string, fallback = '輸出結果.zip'): string {
  return sanitizeWithExtension(rawName, '.zip', fallback);
}

export function sanitizeJpgFilename(rawName: string, fallback = '輸出頁面.jpg'): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\.+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.toLowerCase().endsWith('.jpg') || cleaned.toLowerCase().endsWith('.jpeg')) {
    return cleaned;
  }
  return `${cleaned}.jpg`;
}

/**
 * 透過本機 Blob URL 觸發檔案下載，並完整保留中文檔名
 */
export function triggerFileDownload(
  bytes: Uint8Array,
  fileName: string,
  mimeType: DownloadMimeType = 'application/pdf',
): string {
  const safeName =
    mimeType === 'application/zip'
      ? sanitizeZipFilename(fileName)
      : mimeType === 'image/jpeg'
        ? sanitizeJpgFilename(fileName)
        : sanitizeOutputFilename(fileName);

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);

  return safeName;
}

export function triggerPdfDownload(bytes: Uint8Array, fileName: string): string {
  return triggerFileDownload(bytes, fileName, 'application/pdf');
}

export function sanitizeMarkdownFilename(rawName: string, fallback = '輸出內容.md'): string {
  return sanitizeWithExtension(rawName, '.md', fallback);
}

export function triggerTextDownload(
  content: string,
  fileName: string,
  mimeType = 'text/markdown; charset=utf-8',
): string {
  const safeName = mimeType.includes('markdown')
    ? sanitizeMarkdownFilename(fileName)
    : sanitizeWithExtension(fileName, '.txt', '輸出內容.txt');

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);

  return safeName;
}
