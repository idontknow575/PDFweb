import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
} from '@cantoo/pdf-lib';
import { unzlibSync } from 'fflate';
import { PdfAppError } from '../types/pdf';
import { classifyPdfError, hasPdfHeader } from './pdf-validation';
import type { ProgressCallback } from './page-ops';

export interface QpdfModuleInstance {
  callMain: (args: string[]) => number;
  FS: {
    writeFile: (path: string, data: Uint8Array) => void;
    readFile: (path: string) => Uint8Array;
    unlink: (path: string) => void;
  };
}

export type QpdfFactory = () => Promise<QpdfModuleInstance>;

interface QpdfRunResult {
  exitCode: number;
  outputBytes: Uint8Array | null;
}

/**
 * 以獨立 MEMFS 執行單次 qpdf 指令，完成後確實清除虛擬檔案系統暫存檔
 */
async function execQpdf(
  createQpdf: QpdfFactory,
  args: string[],
  inputBytes: Uint8Array,
  readOutput = true,
): Promise<QpdfRunResult> {
  const qpdf = await createQpdf();
  const inPath = '/in.pdf';
  const outPath = '/out.pdf';

  try {
    qpdf.FS.writeFile(inPath, inputBytes);
    let exitCode = 0;
    try {
      exitCode = qpdf.callMain(args.slice());
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      exitCode = typeof status === 'number' ? status : 2;
    }

    let outputBytes: Uint8Array | null = null;
    if (readOutput) {
      try {
        const raw = qpdf.FS.readFile(outPath);
        // 複製獨立 Uint8Array，避免持有 WASM heap buffer 引用導致記憶體無法釋放
        outputBytes = new Uint8Array(raw.byteLength);
        outputBytes.set(raw);
      } catch {
        outputBytes = null;
      }
    }

    return { exitCode, outputBytes };
  } finally {
    try {
      qpdf.FS.unlink(inPath);
    } catch {
      // ignore
    }
    try {
      qpdf.FS.unlink(outPath);
    } catch {
      // ignore
    }
  }
}

function containsEncryptDict(bytes: Uint8Array): boolean {
  // 檢查檔案尾端（或全文前/後區段）是否含 /Encrypt 字典標記
  const tailStart = Math.max(0, bytes.length - 65536);
  const tail = new TextDecoder('latin1').decode(bytes.subarray(tailStart));
  if (tail.includes('/Encrypt')) return true;
  if (tailStart > 0) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
    if (head.includes('/Encrypt')) return true;
  }
  return false;
}

async function inspectOutputPageCount(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  return doc.getPageCount();
}

// =========================
// 1. 加密 PDF（AES-256）
// =========================

export interface EncryptPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  allowPrint: boolean;
  allowCopy: boolean;
  allowModify: boolean;
}

export interface EncryptPdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

export async function encryptPdfWithQpdf(
  createQpdf: QpdfFactory,
  input: { name: string; bytes: Uint8Array },
  options: EncryptPdfOptions,
  onProgress?: ProgressCallback,
): Promise<EncryptPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案再進行加密。',
      fileName: input.name,
    });
  }

  const userPwd = options.userPassword;
  if (!userPwd) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未設定開啟密碼',
      message: '請輸入要保護此 PDF 的開啟密碼。',
      suggestion: '請輸入至少 1 個字元的密碼並再次確認。',
    });
  }

  onProgress?.({ percent: 18, label: '正在檢查原始 PDF 結構...' });

  // 先檢查檔案是否已加密（避免對加密檔未解鎖直接二次加密）
  const checkEnc = await execQpdf(createQpdf, ['--is-encrypted', '/in.pdf'], input.bytes, false);
  if (checkEnc.exitCode === 0) {
    throw new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: '檔案已經加密保護',
      message: `「${input.name}」本身已有加密設定。`,
      suggestion: '若需更換密碼，請先使用「解除密碼」移除原密碼後再重新加密。',
      fileName: input.name,
    });
  }
  const checkPages = await execQpdf(createQpdf, ['--show-npages', '/in.pdf'], input.bytes, false);
  if (checkPages.exitCode === 2) {
    if (containsEncryptDict(input.bytes)) {
      throw new PdfAppError({
        code: 'ENCRYPTED_PDF',
        title: '檔案已經設定開啟密碼',
        message: `「${input.name}」目前受密碼保護，無法直接重新加密。`,
        suggestion: '請先使用「解除密碼」輸入原密碼解鎖後，再設定新密碼。',
        fileName: input.name,
      });
    }
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: 'PDF 檔案損毀無法加密',
      message: `「${input.name}」結構受損，無法正常讀取。`,
      suggestion: '建議先使用「修復 PDF」嘗試修復後再進行加密。',
      fileName: input.name,
    });
  }

  const ownerPwd = options.ownerPassword?.trim() || userPwd;
  const args = [
    '/in.pdf',
    '--encrypt',
    userPwd,
    ownerPwd,
    '256',
    `--print=${options.allowPrint ? 'full' : 'none'}`,
    `--extract=${options.allowCopy ? 'y' : 'n'}`,
    `--modify=${options.allowModify ? 'all' : 'none'}`,
    '--',
    '/out.pdf',
  ];

  onProgress?.({ percent: 55, label: '正在使用 QPDF（AES-256）加密檔案...' });
  const res = await execQpdf(createQpdf, args, input.bytes, true);

  if ((res.exitCode !== 0 && res.exitCode !== 3) || !res.outputBytes || !hasPdfHeader(res.outputBytes)) {
    throw new PdfAppError({
      code: 'UNKNOWN_ERROR',
      title: 'PDF 加密失敗',
      message: `加密「${input.name}」時發生錯誤（QPDF 狀態碼 ${res.exitCode}）。`,
      suggestion: '請確認原檔未損壞，或先嘗試修復 PDF 後再試。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 90, label: '正在驗證加密結果...' });
  let pageCount = 0;
  try {
    pageCount = await inspectOutputPageCount(input.bytes);
  } catch {
    pageCount = 0;
  }

  onProgress?.({ percent: 100, label: 'AES-256 加密完成' });
  return { bytes: res.outputBytes, pageCount };
}

// =========================
// 2. 解鎖 PDF（僅處理已知密碼）
// =========================

export interface UnlockPdfResult {
  bytes: Uint8Array;
  pageCount: number;
}

export async function unlockPdfWithQpdf(
  createQpdf: QpdfFactory,
  input: { name: string; bytes: Uint8Array },
  password: string,
  onProgress?: ProgressCallback,
): Promise<UnlockPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 20, label: '正在檢查檔案加密狀態...' });

  // 判斷是否為未加密 PDF：--is-encrypted 非 0 且無密碼可讀取頁數
  const isEncEmpty = await execQpdf(createQpdf, ['--is-encrypted', '/in.pdf'], input.bytes, false);
  if (isEncEmpty.exitCode !== 0) {
    const canOpenNoPwd = await execQpdf(createQpdf, ['--show-npages', '/in.pdf'], input.bytes, false);
    if (canOpenNoPwd.exitCode === 0 || canOpenNoPwd.exitCode === 3) {
      throw new PdfAppError({
        code: 'EMPTY_INPUT',
        title: '此 PDF 並未加密',
        message: `「${input.name}」沒有設定密碼或權限保護，不需要解鎖。`,
        suggestion: '您可以直接將此檔案用於其他工具或閱讀器。',
        fileName: input.name,
      });
    }
  }

  onProgress?.({ percent: 55, label: '正在驗證密碼並移除加密保護...' });
  const args = [`--password=${password}`, '--decrypt', '/in.pdf', '/out.pdf'];
  const res = await execQpdf(createQpdf, args, input.bytes, true);

  if ((res.exitCode !== 0 && res.exitCode !== 3) || !res.outputBytes || !hasPdfHeader(res.outputBytes)) {
    if (containsEncryptDict(input.bytes) || isEncEmpty.exitCode === 0) {
      throw new PdfAppError({
        code: 'ENCRYPTED_PDF',
        title: '密碼不正確',
        message: `無法以您輸入的密碼解鎖「${input.name}」。`,
        suggestion: '密碼不正確，請重新確認（留意大小寫、全半形與前後空白；本工具不提供密碼破解）。',
        fileName: input.name,
      });
    }
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: 'PDF 檔案已損毀',
      message: `「${input.name}」結構異常，無法解鎖。`,
      suggestion: '請確認原檔未損毀，或嘗試使用「修復 PDF」。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 90, label: '正在驗證解鎖後的 PDF...' });
  const pageCount = await inspectOutputPageCount(res.outputBytes);
  if (pageCount < 1) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: '解鎖結果異常',
      message: '解鎖後的檔案不含有效頁面。',
      suggestion: '請確認原始加密檔案內容正常。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 100, label: '解鎖完成' });
  return { bytes: res.outputBytes, pageCount };
}

// =========================
// 3. 修復 PDF（重建 xref、串流與頁面樹）
// =========================

export interface RepairPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  hadWarnings: boolean;
}

export async function repairPdfWithQpdf(
  createQpdf: QpdfFactory,
  input: { name: string; bytes: Uint8Array },
  onProgress?: ProgressCallback,
): Promise<RepairPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的檔頭不是 PDF 格式，無法進行 PDF 結構修復。`,
      suggestion: '請確認您選擇的是 PDF 檔案（若檔頭已完全遺失則無法還原）。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 25, label: '正在透過 QPDF 掃描並嘗試重建交叉參照表與頁面結構...' });

  // 檢查是否為需密碼開啟的加密檔
  const checkEnc = await execQpdf(createQpdf, ['--is-encrypted', '/in.pdf'], input.bytes, false);
  const repairArgs = ['--object-streams=preserve', '/in.pdf', '/out.pdf'];
  const res = await execQpdf(createQpdf, repairArgs, input.bytes, true);

  if ((res.exitCode !== 0 && res.exitCode !== 3) || !res.outputBytes || !hasPdfHeader(res.outputBytes)) {
    if (checkEnc.exitCode !== 0 && containsEncryptDict(input.bytes)) {
      throw new PdfAppError({
        code: 'ENCRYPTED_PDF',
        title: '加密檔案無法直接修復',
        message: `「${input.name}」受密碼保護，修復前須先解鎖。`,
        suggestion: '若您知道密碼，請先使用「解除密碼」後再進行修復。',
        fileName: input.name,
      });
    }
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: '此檔案損毀過重無法修復',
      message: `「${input.name}」的檔案結構或頁面物件遺失嚴重，QPDF 無法重建出有效的 PDF。`,
      suggestion: '建議從原始來源重新下載、向寄件人索取新檔，或由原始軟體重新匯出。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 80, label: '正在驗證修復後的檔案完整性...' });

  // 嚴格確認修復結果可重新開啟且含有效頁面，絕不輸出空白或損壞假檔
  let pageCount = 0;
  try {
    const checkFixed = await execQpdf(createQpdf, ['--check', '/in.pdf'], res.outputBytes, false);
    if (checkFixed.exitCode === 2) {
      throw new Error('修復輸出未通過 QPDF 完整性檢查');
    }
    pageCount = await inspectOutputPageCount(res.outputBytes);
  } catch (err) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: '此檔案損毀過重無法修復',
      message: `「${input.name}」雖然嘗試重建，但輸出的頁面結構仍不完整，已中止輸出。`,
      suggestion: '請從原始來源重新取得未損毀的檔案。',
      fileName: input.name,
      cause: err,
    });
  }

  if (pageCount < 1) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: '此檔案損毀過重無法修復',
      message: `「${input.name}」修復後找不到任何可顯示的頁面，已取消輸出。`,
      suggestion: '請向原始來源重新取得檔案。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 100, label: '修復完成' });
  return {
    bytes: res.outputBytes,
    pageCount,
    hadWarnings: res.exitCode === 3,
  };
}

// =========================
// 4. 壓縮 PDF（普通：無損 QPDF；強力：保留文字 + 壓縮內嵌點陣圖）
// =========================

export type CompressLevel = 'normal' | 'strong';

export interface CompressPdfResult {
  bytes: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
  wasReduced: boolean;
  reductionPercent: number;
  pageCount: number;
  recompressedImagesCount: number;
}

export interface TargetCompressPdfResult extends CompressPdfResult {
  targetBytes: number;
  reachedTarget: boolean;
  alreadyUnderTarget: boolean;
  roundsExecuted: number;
}

function getFilterNames(dict: PDFDict): string[] {
  const filter = dict.lookup(PDFName.of('Filter'));
  if (!filter) return [];
  if (filter instanceof PDFName) return [filter.decodeText()];
  if (filter instanceof PDFArray) {
    const out: string[] = [];
    for (let i = 0; i < filter.size(); i += 1) {
      const item = filter.lookup(i);
      if (item instanceof PDFName) out.push(item.decodeText());
    }
    return out;
  }
  return ['Unknown'];
}

function getColorSpaceName(dict: PDFDict): string | null {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs instanceof PDFName) return cs.decodeText();
  return null;
}

async function recompressImageWithOffscreenCanvas(
  source: ImageBitmap | ImageData,
  origWidth: number,
  origHeight: number,
  maxEdge: number,
  quality: number,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;

  const scale = Math.min(1, maxEdge / Math.max(origWidth, origHeight));
  const outW = Math.max(1, Math.round(origWidth * scale));
  const outH = Math.max(1, Math.round(origHeight * scale));

  const canvas = new OffscreenCanvas(outW, outH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (source instanceof ImageData) {
    if (outW === origWidth && outH === origHeight) {
      ctx.putImageData(source, 0, 0);
    } else {
      const tmp = new OffscreenCanvas(origWidth, origHeight);
      const tCtx = tmp.getContext('2d');
      if (!tCtx) return null;
      tCtx.putImageData(source, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(tmp, 0, 0, outW, outH);
      tmp.width = 0;
      tmp.height = 0;
    }
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, 0, outW, outH);
  }

  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  canvas.width = 0;
  canvas.height = 0;

  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: outW,
    height: outH,
  };
}

/**
 * 強力模式內嵌點陣圖重壓：
 * - 只處理常見 JPEG（/DCTDecode）與無透明遮罩之 RGB／灰階（/FlateDecode 或未壓縮）圖片
 * - 完整保留文字物件、字型、向量與書籤（絕不將整頁轉成圖片）
 * - 只有在重壓後確實更小時才取代原串流
 */
async function recompressEmbeddedImages(
  pdfBytes: Uint8Array,
  onProgress?: ProgressCallback,
  params: { maxEdge?: number; jpegQuality?: number } = {},
): Promise<{ bytes: Uint8Array; count: number }> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') {
    return { bytes: pdfBytes, count: 0 };
  }

  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });
  } catch {
    return { bytes: pdfBytes, count: 0 };
  }

  const candidates: Array<{ ref: ReturnType<typeof doc.context.enumerateIndirectObjects>[number][0]; stream: PDFRawStream }> = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const subtype = obj.dict.lookup(PDFName.of('Subtype'));
    if (!(subtype instanceof PDFName) || subtype.decodeText() !== 'Image') continue;
    if (obj.dict.lookup(PDFName.of('ImageMask'))) continue;
    if (obj.dict.lookup(PDFName.of('SMask')) || obj.dict.lookup(PDFName.of('Mask'))) continue;
    candidates.push({ ref, stream: obj });
  }

  if (candidates.length === 0) {
    return { bytes: pdfBytes, count: 0 };
  }

  const MAX_EDGE = params.maxEdge ?? 2400;
  const JPEG_QUALITY = params.jpegQuality ?? 0.62;
  let count = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const { ref, stream } = candidates[i];
    const dict = stream.dict;
    const widthObj = dict.lookup(PDFName.of('Width'));
    const heightObj = dict.lookup(PDFName.of('Height'));
    const bpcObj = dict.lookup(PDFName.of('BitsPerComponent'));
    if (!(widthObj instanceof PDFNumber) || !(heightObj instanceof PDFNumber)) continue;

    const w = widthObj.asNumber();
    const h = heightObj.asNumber();
    const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
    // 略過極小圖示與非 8-bit 特殊通道
    if (w < 64 || h < 64 || bpc !== 8) continue;

    const filters = getFilterNames(dict);
    const cs = getColorSpaceName(dict);
    const rawContents = stream.contents;

    onProgress?.({
      percent: Math.round(20 + ((i + 0.5) / candidates.length) * 45),
      label: `正在最佳化內嵌圖片 (${i + 1} / ${candidates.length})...`,
    });

    try {
      let encoded: { bytes: Uint8Array; width: number; height: number } | null = null;

      if (filters.length === 1 && filters[0] === 'DCTDecode') {
        if (cs && cs !== 'DeviceRGB' && cs !== 'DeviceGray') continue;
        const copy = new Uint8Array(rawContents.byteLength);
        copy.set(rawContents);
        const bitmap = await createImageBitmap(new Blob([copy], { type: 'image/jpeg' }));
        try {
          encoded = await recompressImageWithOffscreenCanvas(
            bitmap,
            bitmap.width,
            bitmap.height,
            MAX_EDGE,
            JPEG_QUALITY,
          );
        } finally {
          bitmap.close();
        }
      } else if (
        (filters.length === 0 || (filters.length === 1 && filters[0] === 'FlateDecode')) &&
        (cs === 'DeviceRGB' || cs === 'DeviceGray') &&
        !dict.lookup(PDFName.of('DecodeParms'))
      ) {
        const decoded = filters[0] === 'FlateDecode' ? unzlibSync(rawContents) : rawContents;
        const channels = cs === 'DeviceRGB' ? 3 : 1;
        if (decoded.byteLength !== w * h * channels) continue;

        const rgba = new Uint8ClampedArray(w * h * 4);
        if (channels === 3) {
          for (let p = 0, q = 0; p < decoded.byteLength; p += 3, q += 4) {
            rgba[q] = decoded[p];
            rgba[q + 1] = decoded[p + 1];
            rgba[q + 2] = decoded[p + 2];
            rgba[q + 3] = 255;
          }
        } else {
          for (let p = 0, q = 0; p < decoded.byteLength; p += 1, q += 4) {
            const v = decoded[p];
            rgba[q] = v;
            rgba[q + 1] = v;
            rgba[q + 2] = v;
            rgba[q + 3] = 255;
          }
        }
        const imgData = new ImageData(rgba, w, h);
        encoded = await recompressImageWithOffscreenCanvas(imgData, w, h, MAX_EDGE, JPEG_QUALITY);
      }

      if (encoded && encoded.bytes.byteLength < rawContents.byteLength * 0.94) {
        const newDict = dict.clone(doc.context);
        newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        newDict.set(PDFName.of('Width'), PDFNumber.of(encoded.width));
        newDict.set(PDFName.of('Height'), PDFNumber.of(encoded.height));
        newDict.set(PDFName.of('Length'), PDFNumber.of(encoded.bytes.byteLength));
        newDict.delete(PDFName.of('DecodeParms'));

        const replacement = PDFRawStream.of(newDict, encoded.bytes);
        doc.context.assign(ref, replacement);
        count += 1;
      }
    } catch {
      // 單張圖片若無法重壓則保留原圖，不影響整份文件
    }
  }

  if (count === 0) {
    return { bytes: pdfBytes, count: 0 };
  }

  const saved = await doc.save({ useObjectStreams: false });
  return { bytes: saved, count };
}

export async function compressPdfWithQpdf(
  createQpdf: QpdfFactory,
  input: { name: string; bytes: Uint8Array },
  level: CompressLevel,
  onProgress?: ProgressCallback,
): Promise<CompressPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
      fileName: input.name,
    });
  }

  onProgress?.({ percent: 10, label: '正在檢查 PDF 結構...' });

  // 檢查加密或損毀
  const isEnc = await execQpdf(createQpdf, ['--is-encrypted', '/in.pdf'], input.bytes, false);
  const npages = await execQpdf(createQpdf, ['--show-npages', '/in.pdf'], input.bytes, false);
  if (isEnc.exitCode === 0 || (npages.exitCode === 2 && containsEncryptDict(input.bytes))) {
    throw new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: '加密檔案無法直接壓縮',
      message: `「${input.name}」設有密碼保護，無法直接壓縮。`,
      suggestion: '請先使用「解除密碼」移除密碼保護後再壓縮。',
      fileName: input.name,
    });
  }
  if (npages.exitCode === 2) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: 'PDF 檔案已損毀',
      message: `「${input.name}」結構異常，無法壓縮。`,
      suggestion: '請先嘗試使用「修復 PDF」修復檔案後再壓縮。',
      fileName: input.name,
    });
  }

  let workingBytes = input.bytes;
  let recompressedImagesCount = 0;

  if (level === 'strong') {
    onProgress?.({ percent: 18, label: '正在分析並最佳化內嵌點陣圖片（保留文字）...' });
    const imgPass = await recompressEmbeddedImages(workingBytes, onProgress);
    workingBytes = imgPass.bytes;
    recompressedImagesCount = imgPass.count;
  }

  onProgress?.({ percent: 72, label: '正在透過 QPDF 執行結構清理與串流壓縮...' });
  const qpdfArgs = [
    '--object-streams=generate',
    '--compress-streams=y',
    '--recompress-flate',
    '--compression-level=9',
    '--remove-unreferenced-resources=yes',
    '/in.pdf',
    '/out.pdf',
  ];
  const res = await execQpdf(createQpdf, qpdfArgs, workingBytes, true);

  if ((res.exitCode !== 0 && res.exitCode !== 3) || !res.outputBytes || !hasPdfHeader(res.outputBytes)) {
    throw classifyPdfError(new Error('QPDF 壓縮失敗'), input.name);
  }

  onProgress?.({ percent: 92, label: '正在比對壓縮前後體積...' });
  const originalSize = input.bytes.byteLength;
  const candidateSize = res.outputBytes.byteLength;
  const wasReduced = candidateSize < originalSize;
  const finalBytes = wasReduced ? res.outputBytes : input.bytes.slice();
  const reductionPercent = wasReduced
    ? Math.round(((originalSize - candidateSize) / originalSize) * 1000) / 10
    : 0;

  let pageCount = 0;
  try {
    pageCount = await inspectOutputPageCount(finalBytes);
  } catch {
    pageCount = 0;
  }

  onProgress?.({ percent: 100, label: wasReduced ? '壓縮完成' : '檔案未變小，已保留原檔' });

  return {
    bytes: finalBytes,
    originalBytes: originalSize,
    compressedBytes: finalBytes.byteLength,
    wasReduced,
    reductionPercent,
    pageCount,
    recompressedImagesCount,
  };
}

const QPDF_COMPRESS_ARGS = [
  '--object-streams=generate',
  '--compress-streams=y',
  '--recompress-flate',
  '--compression-level=9',
  '--remove-unreferenced-resources=yes',
  '/in.pdf',
  '/out.pdf',
];

/**
 * 指定目標大小壓縮（多輪二分搜尋，上限 6 輪，優先保留可選取文字）：
 * 1. 若原檔已小於或等於目標大小，直接回報不需壓縮
 * 2. 先嘗試無損結構壓縮；若已達標立即回傳
 * 3. 再測試保文字最低畫質下限，若仍大於目標則誠實回報最小可達成體積
 * 4. 否則以二分搜尋尋找「不超過目標大小」的最高畫質／解析度組合
 */
export async function compressPdfToTargetSizeWithQpdf(
  createQpdf: QpdfFactory,
  input: { name: string; bytes: Uint8Array },
  targetBytes: number,
  onProgress?: ProgressCallback,
): Promise<TargetCompressPdfResult> {
  if (!hasPdfHeader(input.bytes)) {
    throw new PdfAppError({
      code: 'NOT_A_PDF',
      title: '這不是有效的 PDF 檔案',
      message: `「${input.name}」的內容不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
      fileName: input.name,
    });
  }

  const originalSize = input.bytes.byteLength;
  const safeTarget = Number.isFinite(targetBytes)
    ? Math.max(10 * 1024, Math.floor(targetBytes))
    : 1024 * 1024;

  onProgress?.({ percent: 6, label: '正在檢查 PDF 結構...' });
  const isEnc = await execQpdf(createQpdf, ['--is-encrypted', '/in.pdf'], input.bytes, false);
  const npages = await execQpdf(createQpdf, ['--show-npages', '/in.pdf'], input.bytes, false);
  if (isEnc.exitCode === 0 || (npages.exitCode === 2 && containsEncryptDict(input.bytes))) {
    throw new PdfAppError({
      code: 'ENCRYPTED_PDF',
      title: '加密檔案無法直接壓縮',
      message: `「${input.name}」設有密碼保護，無法直接壓縮。`,
      suggestion: '請先使用「解除密碼」移除密碼保護後再壓縮。',
      fileName: input.name,
    });
  }
  if (npages.exitCode === 2) {
    throw new PdfAppError({
      code: 'CORRUPTED_PDF',
      title: 'PDF 檔案已損毀',
      message: `「${input.name}」結構異常，無法壓縮。`,
      suggestion: '請先嘗試使用「修復 PDF」修復檔案後再壓縮。',
      fileName: input.name,
    });
  }

  const pageCount = await inspectOutputPageCount(input.bytes).catch(() => 0);

  if (originalSize <= safeTarget) {
    onProgress?.({ percent: 100, label: '原檔已小於目標大小，不需壓縮' });
    return {
      bytes: input.bytes.slice(),
      originalBytes: originalSize,
      compressedBytes: originalSize,
      wasReduced: false,
      reductionPercent: 0,
      pageCount,
      recompressedImagesCount: 0,
      targetBytes: safeTarget,
      reachedTarget: true,
      alreadyUnderTarget: true,
      roundsExecuted: 0,
    };
  }

  let roundsExecuted = 0;

  // 第 1 輪：先嘗試無損結構壓縮（完全不降圖片品質）
  roundsExecuted += 1;
  onProgress?.({ percent: 14, label: '第 1 輪：嘗試無損結構壓縮...' });
  const losslessRes = await execQpdf(createQpdf, QPDF_COMPRESS_ARGS, input.bytes, true);
  let bestBytes: Uint8Array =
    losslessRes.outputBytes &&
    hasPdfHeader(losslessRes.outputBytes) &&
    losslessRes.outputBytes.byteLength < originalSize
      ? losslessRes.outputBytes
      : input.bytes.slice();
  let bestImagesCount = 0;

  if (bestBytes.byteLength <= safeTarget) {
    const reductionPercent =
      Math.round(((originalSize - bestBytes.byteLength) / originalSize) * 1000) / 10;
    onProgress?.({ percent: 100, label: '已透過無損壓縮達到目標大小' });
    return {
      bytes: bestBytes,
      originalBytes: originalSize,
      compressedBytes: bestBytes.byteLength,
      wasReduced: bestBytes.byteLength < originalSize,
      reductionPercent: Math.max(0, reductionPercent),
      pageCount,
      recompressedImagesCount: 0,
      targetBytes: safeTarget,
      reachedTarget: true,
      alreadyUnderTarget: false,
      roundsExecuted,
    };
  }

  const runImageLevel = async (t: number): Promise<{ bytes: Uint8Array; count: number }> => {
    const clamped = Math.max(0, Math.min(1, t));
    const maxEdge = Math.round(520 + clamped * (2400 - 520));
    const jpegQuality = Math.round((0.18 + clamped * (0.86 - 0.18)) * 100) / 100;
    const imgPass = await recompressEmbeddedImages(input.bytes, undefined, {
      maxEdge,
      jpegQuality,
    });
    const qRes = await execQpdf(createQpdf, QPDF_COMPRESS_ARGS, imgPass.bytes, true);
    if ((qRes.exitCode === 0 || qRes.exitCode === 3) && qRes.outputBytes && hasPdfHeader(qRes.outputBytes)) {
      return { bytes: qRes.outputBytes, count: imgPass.count };
    }
    return { bytes: imgPass.bytes, count: imgPass.count };
  };

  // 第 2 輪：測試保文字模式的最低下限（t = 0），確認是否有機會達標
  roundsExecuted += 1;
  onProgress?.({ percent: 30, label: '第 2 輪：測試保留文字模式可壓縮下限...' });
  const minAttempt = await runImageLevel(0);
  if (minAttempt.bytes.byteLength < bestBytes.byteLength) {
    bestBytes = minAttempt.bytes;
    bestImagesCount = minAttempt.count;
  }

  if (minAttempt.bytes.byteLength > safeTarget) {
    const wasReduced = bestBytes.byteLength < originalSize;
    const reductionPercent = wasReduced
      ? Math.round(((originalSize - bestBytes.byteLength) / originalSize) * 1000) / 10
      : 0;
    onProgress?.({ percent: 100, label: '保文字模式已壓至下限，仍大於目標大小' });
    return {
      bytes: bestBytes,
      originalBytes: originalSize,
      compressedBytes: bestBytes.byteLength,
      wasReduced,
      reductionPercent,
      pageCount,
      recompressedImagesCount: bestImagesCount,
      targetBytes: safeTarget,
      reachedTarget: false,
      alreadyUnderTarget: false,
      roundsExecuted,
    };
  }

  // 第 3–6 輪：二分搜尋尋找「<= safeTarget」的最高畫質參數 t
  let lo = 0;
  let hi = 1;
  let bestFittingBytes = minAttempt.bytes;
  let bestFittingCount = minAttempt.count;

  const maxBinaryRounds = 4;
  for (let step = 1; step <= maxBinaryRounds; step += 1) {
    const mid = (lo + hi) / 2;
    roundsExecuted += 1;
    const pct = Math.round(35 + (step / maxBinaryRounds) * 58);
    onProgress?.({
      percent: pct,
      label: `第 ${roundsExecuted} 輪：二分逼近目標大小（尋找最佳畫質）...`,
    });
    const attempt = await runImageLevel(mid);
    if (attempt.bytes.byteLength <= safeTarget) {
      bestFittingBytes = attempt.bytes;
      bestFittingCount = attempt.count;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const finalBytes =
    bestFittingBytes.byteLength < originalSize ? bestFittingBytes : input.bytes.slice();
  const wasReduced = finalBytes.byteLength < originalSize;
  const reductionPercent = wasReduced
    ? Math.round(((originalSize - finalBytes.byteLength) / originalSize) * 1000) / 10
    : 0;

  onProgress?.({ percent: 100, label: '已逼近目標大小完成壓縮' });
  return {
    bytes: finalBytes,
    originalBytes: originalSize,
    compressedBytes: finalBytes.byteLength,
    wasReduced,
    reductionPercent,
    pageCount,
    recompressedImagesCount: bestFittingCount,
    targetBytes: safeTarget,
    reachedTarget: finalBytes.byteLength <= safeTarget,
    alreadyUnderTarget: false,
    roundsExecuted,
  };
}
