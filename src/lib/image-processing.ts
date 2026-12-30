import { PdfAppError } from '../types/pdf';

export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

/**
 * 透過檔頭 Magic Bytes 判斷圖片格式（JPG / PNG / WebP），不只依賴副檔名
 */
export function detectSupportedImageMime(bytes: Uint8Array): SupportedImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * 讀取 JPEG APP1 EXIF Orientation 標記（1–8），無法讀取或無標記時回傳 1
 */
export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffe1) {
      const length = view.getUint16(offset, false);
      if (offset + length > view.byteLength) return 1;
      // Check "Exif\0\0"
      if (
        offset + 8 <= view.byteLength &&
        view.getUint32(offset + 2, false) === 0x45786966 &&
        view.getUint16(offset + 6, false) === 0x0000
      ) {
        const tiffStart = offset + 8;
        if (tiffStart + 8 > view.byteLength) return 1;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + firstIfdOffset;
        if (ifdStart + 2 > view.byteLength) return 1;
        const entries = view.getUint16(ifdStart, littleEndian);
        for (let i = 0; i < entries; i += 1) {
          const entryOffset = ifdStart + 2 + i * 12;
          if (entryOffset + 12 > view.byteLength) break;
          const tag = view.getUint16(entryOffset, littleEndian);
          if (tag === 0x0112) {
            const val = view.getUint16(entryOffset + 8, littleEndian);
            return val >= 1 && val <= 8 ? val : 1;
          }
        }
      }
      return 1;
    }
    if ((marker & 0xff00) !== 0xff00) break;
    if (marker === 0xffda || marker === 0xffd9) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2) break;
    offset += segLen;
  }

  return 1;
}

export interface NormalizedImageResult {
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  previewBlobUrl: string;
  exifNormalized: boolean;
}

async function decodeBitmapWithOrientation(blob: Blob): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  close: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // 部分環境不支援 options，回退至 Image 元素
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('圖片解碼失敗'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      close: () => {},
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 讀取並正規化圖片：
 * - 驗證 JPG / PNG / WebP 標頭
 * - 使用 imageOrientation: 'from-image' 進行 EXIF 方向正規化，避免手機直拍照片匯出 PDF 後橫躺
 * - WebP 或含 EXIF 旋轉的 JPG 會轉繪為正確方向的標準 PNG/JPG，立即歸零釋放 canvas
 */
export async function normalizeImageForPdf(file: File): Promise<NormalizedImageResult> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectSupportedImageMime(rawBytes);

  if (!detected) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '不支援的圖片格式',
      message: `「${file.name}」不是有效的 JPG、PNG 或 WebP 圖片。`,
      suggestion: '請選擇 JPG、PNG 或 WebP 格式的圖片檔案。',
      fileName: file.name,
    });
  }

  const exifOrientation = detected === 'image/jpeg' ? readJpegExifOrientation(rawBytes) : 1;
  const needsCanvasReencode = detected === 'image/webp' || exifOrientation !== 1;
  const rawBlob = new Blob([rawBytes], { type: detected });

  let decoded: Awaited<ReturnType<typeof decodeBitmapWithOrientation>>;
  try {
    decoded = await decodeBitmapWithOrientation(rawBlob);
  } catch (err) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: '圖片檔案已損壞',
      message: `無法讀取圖片「${file.name}」。`,
      suggestion: '請確認原圖可以正常開啟，或重新另存後再試一次。',
      fileName: file.name,
      cause: err,
    });
  }

  try {
    if (!needsCanvasReencode && (detected === 'image/jpeg' || detected === 'image/png')) {
      return {
        bytes: rawBytes,
        mimeType: detected,
        width: decoded.width,
        height: decoded.height,
        previewBlobUrl: URL.createObjectURL(rawBlob),
        exifNormalized: false,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, decoded.width);
    canvas.height = Math.max(1, decoded.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('瀏覽器無法建立 2D 畫布');
    }

    const outMime: 'image/jpeg' | 'image/png' =
      detected === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    if (outMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), outMime, outMime === 'image/jpeg' ? 0.92 : undefined),
    );
    canvas.width = 0;
    canvas.height = 0;

    if (!outBlob) {
      throw new Error('圖片轉換輸出失敗');
    }

    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    return {
      bytes: outBytes,
      mimeType: outMime,
      width: decoded.width,
      height: decoded.height,
      previewBlobUrl: URL.createObjectURL(outBlob),
      exifNormalized: exifOrientation !== 1,
    };
  } finally {
    decoded.close();
  }
}

/**
 * 簽名圖片白底去背（亮度閾值處理，將接近白色的背景像素轉為透明並輸出 PNG）
 */
export async function removeWhiteBackgroundToPng(
  bytes: Uint8Array,
  mimeType: SupportedImageMime,
  threshold = 232,
): Promise<{ bytes: Uint8Array; width: number; height: number; previewBlobUrl: string }> {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: mimeType });
  const decoded = await decodeBitmapWithOrientation(blob);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, decoded.width);
  canvas.height = Math.max(1, decoded.height);

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('瀏覽器無法建立 2D 畫布');

    ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    const softEdge = Math.max(0, threshold - 28);

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const a = d[i + 3];
      if (a === 0) continue;

      // 計算感知亮度與低飽和度判斷（確保彩色簽名不被誤刪）
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);

      if (lum >= threshold && spread < 35) {
        d[i + 3] = 0;
      } else if (lum >= softEdge && spread < 30) {
        // 柔邊抗鋸齒過渡
        const ratio = (threshold - lum) / (threshold - softEdge);
        d[i + 3] = Math.round(a * Math.max(0, Math.min(1, ratio)));
      }
    }

    ctx.putImageData(imgData, 0, 0);
    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!outBlob) throw new Error('去背轉換失敗');

    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    return {
      bytes: outBytes,
      width: canvas.width,
      height: canvas.height,
      previewBlobUrl: URL.createObjectURL(outBlob),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    decoded.close();
  }
}

/**
 * 掃描影像處理：原圖或高對比黑白文件效果（直接輸出 JPEG bytes 與預覽 Blob URL）
 */
export async function processScanCapture(
  source: HTMLVideoElement | Blob,
  mode: 'original' | 'bw',
): Promise<{ bytes: Uint8Array; width: number; height: number; previewBlobUrl: string }> {
  const canvas = document.createElement('canvas');
  let closeBitmap: (() => void) | null = null;

  try {
    if (source instanceof Blob) {
      const decoded = await decodeBitmapWithOrientation(source);
      closeBitmap = decoded.close;
      canvas.width = Math.max(1, decoded.width);
      canvas.height = Math.max(1, decoded.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('無法建立畫布');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    } else {
      canvas.width = Math.max(1, source.videoWidth || 1280);
      canvas.height = Math.max(1, source.videoHeight || 960);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('無法建立畫布');
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    }

    if (mode === 'bw') {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        // 計算平均亮度作為簡易動態基準，強化紙張白底與黑字對比
        let sumLum = 0;
        const pixelCount = d.length / 4;
        for (let i = 0; i < d.length; i += 4) {
          sumLum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        }
        const avg = sumLum / Math.max(1, pixelCount);
        const cutoff = Math.min(205, Math.max(115, avg * 0.88));

        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          // 高對比黑白文件（保留微弱灰階避免細字斷裂）
          let v: number;
          if (lum >= cutoff + 18) {
            v = 255;
          } else if (lum <= cutoff - 28) {
            v = 18;
          } else {
            v = Math.round(((lum - (cutoff - 28)) / 46) * 237 + 18);
          }
          d[i] = v;
          d[i + 1] = v;
          d[i + 2] = v;
        }
        ctx.putImageData(imgData, 0, 0);
      }
    }

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', mode === 'bw' ? 0.85 : 0.9),
    );
    if (!outBlob) throw new Error('影像擷取失敗');

    const bytes = new Uint8Array(await outBlob.arrayBuffer());
    return {
      bytes,
      width: canvas.width,
      height: canvas.height,
      previewBlobUrl: URL.createObjectURL(outBlob),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    closeBitmap?.();
  }
}
