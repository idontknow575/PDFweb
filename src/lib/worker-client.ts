import { PdfAppError, type MergePdfResult, type MergeSourceInput } from '../types/pdf';
import type {
  CropOptions,
  CropPdfResult,
  OperationProgress,
  OrganizePdfResult,
  OrganizePlanItem,
  OrganizeSource,
  PageNumberOptions,
  PageNumberResult,
  RotatePdfResult,
  SplitGroupInput,
  WatermarkOptions,
  WatermarkResult,
} from './page-ops';
import type {
  FillFormResult,
  FormFieldUpdate,
  ImagesToPdfOptions,
  ImagesToPdfResult,
  ImageToPdfInput,
  InspectFormResult,
  SignatureImageAsset,
  SignaturePlacement,
  SignPdfResult,
} from './stage2-ops';
import type {
  EditAnnotation,
  EditImageAsset,
  EditPdfResult,
  RedactedRasterPage,
  RedactHiddenContentRisks,
  RedactPdfResult,
} from './stage4-ops';
import type { OcrPageData, OcrPdfResult } from './ocr-ops';
import type {
  IdCopyPdfOptions,
  IdCopyPdfResult,
  NupOptions,
  NupPdfResult,
  PacketImageSource,
  PacketPaperMode,
  PacketPdfResult,
  PacketPdfSource,
  PacketPlanItem,
} from './stage5b-ops';
import type { ZipFileEntry } from './zip';
import type { PdfWorkerRequest, PdfWorkerResponse } from '../workers/pdf-ops.worker';

export interface SplitWorkerResult {
  isZip: boolean;
  zipBytes?: Uint8Array;
  singleBytes?: Uint8Array;
  suggestedFileName: string;
  totalOutputPages: number;
  files: Array<{ name: string; pageCount: number; label: string; byteLength: number }>;
}

interface PendingTask {
  resolve: (data: unknown) => void;
  reject: (err: PdfAppError) => void;
  onProgress?: (p: OperationProgress) => void;
}

let workerInstance: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<number, PendingTask>();

function getNotoFontUrl(): string {
  return new URL('/fonts/NotoSansTC-Regular.otf', window.location.origin).href;
}

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../workers/pdf-ops.worker.ts', import.meta.url), {
      type: 'module',
    });

    workerInstance.addEventListener('message', (event: MessageEvent<PdfWorkerResponse>) => {
      const msg = event.data;
      const task = pending.get(msg.id);
      if (!task) return;

      if (msg.type === 'progress') {
        task.onProgress?.({ percent: msg.percent, label: msg.label });
        return;
      }

      pending.delete(msg.id);
      if (msg.type === 'result') {
        task.resolve(msg.data);
      } else {
        task.reject(
          new PdfAppError({
            code: msg.error.code,
            title: msg.error.title,
            message: msg.error.message,
            suggestion: msg.error.suggestion,
            fileName: msg.error.fileName,
          }),
        );
      }
    });

    workerInstance.addEventListener('error', (err) => {
      for (const [id, task] of pending.entries()) {
        pending.delete(id);
        task.reject(
          new PdfAppError({
            code: 'UNKNOWN_ERROR',
            title: '背景處理程序發生異常',
            message: err.message || 'Web Worker 執行過程中發生未預期錯誤。',
            suggestion: '請重新整理頁面後再試一次。',
          }),
        );
      }
      workerInstance?.terminate();
      workerInstance = null;
    });
  }
  return workerInstance;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type PdfWorkerPayload = DistributiveOmit<PdfWorkerRequest, 'id'>;

function collectTransferBuffers(
  value: unknown,
  seen: Set<ArrayBuffer> = new Set(),
): Transferable[] {
  if (value instanceof Uint8Array) {
    const buf = value.buffer;
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectTransferBuffers(item, seen);
    }
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectTransferBuffers(v, seen);
    }
  }
  return Array.from(seen);
}

function runWorkerTask<T>(
  payload: PdfWorkerPayload,
  onProgress?: (p: OperationProgress) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextRequestId++;
    pending.set(id, {
      resolve: (data) => resolve(data as T),
      reject,
      onProgress,
    });
    const worker = getWorker();
    const transfer = collectTransferBuffers(payload);
    worker.postMessage({ ...payload, id }, transfer);
  });
}

export function runMergeInWorker(
  inputs: MergeSourceInput[],
  onProgress?: (p: OperationProgress) => void,
): Promise<MergePdfResult> {
  return runWorkerTask<MergePdfResult>(
    { op: 'merge', inputs: inputs.map((i) => ({ name: i.name, bytes: i.bytes.slice() })) },
    onProgress,
  );
}

export function runSplitInWorker(
  input: { name: string; bytes: Uint8Array },
  groups: SplitGroupInput[],
  onProgress?: (p: OperationProgress) => void,
): Promise<SplitWorkerResult> {
  return runWorkerTask<SplitWorkerResult>(
    { op: 'split', input: { name: input.name, bytes: input.bytes.slice() }, groups },
    onProgress,
  );
}

export function runOrganizeInWorker(
  sources: OrganizeSource[],
  plan: OrganizePlanItem[],
  onProgress?: (p: OperationProgress) => void,
): Promise<OrganizePdfResult> {
  return runWorkerTask<OrganizePdfResult>(
    {
      op: 'organize',
      sources: sources.map((s) => ({ id: s.id, name: s.name, bytes: s.bytes.slice() })),
      plan,
    },
    onProgress,
  );
}

export function runRotateInWorker(
  input: { name: string; bytes: Uint8Array },
  deltaByPageIndex: Record<number, number>,
  onProgress?: (p: OperationProgress) => void,
): Promise<RotatePdfResult> {
  return runWorkerTask<RotatePdfResult>(
    { op: 'rotate', input: { name: input.name, bytes: input.bytes.slice() }, deltaByPageIndex },
    onProgress,
  );
}

export function runCropInWorker(
  input: { name: string; bytes: Uint8Array },
  options: CropOptions,
  onProgress?: (p: OperationProgress) => void,
): Promise<CropPdfResult> {
  return runWorkerTask<CropPdfResult>(
    { op: 'crop', input: { name: input.name, bytes: input.bytes.slice() }, options },
    onProgress,
  );
}

export function runPageNumbersInWorker(
  input: { name: string; bytes: Uint8Array },
  options: Omit<PageNumberOptions, 'fontBytes'>,
  onProgress?: (p: OperationProgress) => void,
): Promise<PageNumberResult> {
  return runWorkerTask<PageNumberResult>(
    {
      op: 'page-numbers',
      input: { name: input.name, bytes: input.bytes.slice() },
      options,
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runWatermarkInWorker(
  input: { name: string; bytes: Uint8Array },
  options: WatermarkOptions,
  onProgress?: (p: OperationProgress) => void,
): Promise<WatermarkResult> {
  const safeOptions =
    options.kind === 'image'
      ? { ...options, imageBytes: options.imageBytes.slice() }
      : options;
  return runWorkerTask<WatermarkResult>(
    {
      op: 'watermark',
      input: { name: input.name, bytes: input.bytes.slice() },
      options: safeOptions,
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runImagesToPdfInWorker(
  images: ImageToPdfInput[],
  options: ImagesToPdfOptions,
  onProgress?: (p: OperationProgress) => void,
): Promise<ImagesToPdfResult> {
  return runWorkerTask<ImagesToPdfResult>(
    {
      op: 'images-to-pdf',
      images: images.map((img) => ({
        name: img.name,
        bytes: img.bytes.slice(),
        mimeType: img.mimeType,
      })),
      options,
    },
    onProgress,
  );
}

export function runZipFilesInWorker(
  entries: ZipFileEntry[],
  onProgress?: (p: OperationProgress) => void,
): Promise<{ zipBytes: Uint8Array }> {
  return runWorkerTask<{ zipBytes: Uint8Array }>(
    {
      op: 'zip-files',
      entries: entries.map((e) => ({ name: e.name, bytes: e.bytes.slice() })),
    },
    onProgress,
  );
}

export function runSignPdfInWorker(
  input: { name: string; bytes: Uint8Array },
  assets: SignatureImageAsset[],
  placements: SignaturePlacement[],
  onProgress?: (p: OperationProgress) => void,
): Promise<SignPdfResult> {
  return runWorkerTask<SignPdfResult>(
    {
      op: 'sign-pdf',
      input: { name: input.name, bytes: input.bytes.slice() },
      assets: assets.map((a) => ({ id: a.id, bytes: a.bytes.slice(), mimeType: a.mimeType })),
      placements,
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runInspectFormInWorker(input: {
  name: string;
  bytes: Uint8Array;
}): Promise<InspectFormResult> {
  return runWorkerTask<InspectFormResult>({
    op: 'inspect-form',
    input: { name: input.name, bytes: input.bytes.slice() },
  });
}

export function runFillFormInWorker(
  input: { name: string; bytes: Uint8Array },
  updates: FormFieldUpdate[],
  flatten: boolean,
  onProgress?: (p: OperationProgress) => void,
): Promise<FillFormResult> {
  return runWorkerTask<FillFormResult>(
    {
      op: 'fill-form',
      input: { name: input.name, bytes: input.bytes.slice() },
      updates,
      flatten,
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runEditPdfInWorker(
  input: { name: string; bytes: Uint8Array },
  annotations: EditAnnotation[],
  assets: EditImageAsset[],
  onProgress?: (p: OperationProgress) => void,
): Promise<EditPdfResult> {
  return runWorkerTask<EditPdfResult>(
    {
      op: 'edit-pdf',
      input: { name: input.name, bytes: input.bytes.slice() },
      annotations,
      assets: assets.map((a) => ({ id: a.id, bytes: a.bytes.slice(), mimeType: a.mimeType })),
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runInspectRedactRisksInWorker(input: {
  name: string;
  bytes: Uint8Array;
}): Promise<RedactHiddenContentRisks> {
  return runWorkerTask<RedactHiddenContentRisks>({
    op: 'inspect-redact-risks',
    input: { name: input.name, bytes: input.bytes.slice() },
  });
}

export function runRedactPdfInWorker(
  input: { name: string; bytes: Uint8Array },
  rasterizedPages: RedactedRasterPage[],
  onProgress?: (p: OperationProgress) => void,
): Promise<RedactPdfResult> {
  return runWorkerTask<RedactPdfResult>(
    {
      op: 'redact-pdf',
      input: { name: input.name, bytes: input.bytes.slice() },
      rasterizedPages: rasterizedPages.map((rp) => ({
        ...rp,
        imageBytes: rp.imageBytes.slice(),
      })),
    },
    onProgress,
  );
}

export function runOcrPdfInWorker(
  input: { name: string; bytes: Uint8Array },
  ocrPages: OcrPageData[],
  onProgress?: (p: OperationProgress) => void,
): Promise<OcrPdfResult> {
  return runWorkerTask<OcrPdfResult>(
    {
      op: 'ocr-pdf',
      input: { name: input.name, bytes: input.bytes.slice() },
      ocrPages: ocrPages.map((p) => ({
        ...p,
        imageBytes: p.imageBytes.slice(),
      })),
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runIdCopyInWorker(
  options: Omit<IdCopyPdfOptions, 'fontBytes'>,
  onProgress?: (p: OperationProgress) => void,
): Promise<IdCopyPdfResult> {
  return runWorkerTask<IdCopyPdfResult>(
    {
      op: 'id-copy',
      options: {
        ...options,
        flattenedPage: options.flattenedPage
          ? { ...options.flattenedPage, bytes: options.flattenedPage.bytes.slice() }
          : undefined,
        front: options.front
          ? { ...options.front, bytes: options.front.bytes.slice() }
          : undefined,
        back: options.back ? { ...options.back, bytes: options.back.bytes.slice() } : undefined,
      },
      fontUrl: getNotoFontUrl(),
    },
    onProgress,
  );
}

export function runPacketPdfInWorker(
  pdfSources: PacketPdfSource[],
  imageSources: PacketImageSource[],
  plan: PacketPlanItem[],
  paperMode: PacketPaperMode,
  onProgress?: (p: OperationProgress) => void,
): Promise<PacketPdfResult> {
  return runWorkerTask<PacketPdfResult>(
    {
      op: 'packet-pdf',
      pdfSources: pdfSources.map((s) => ({ id: s.id, name: s.name, bytes: s.bytes.slice() })),
      imageSources: imageSources.map((s) => ({
        id: s.id,
        name: s.name,
        bytes: s.bytes.slice(),
        mimeType: s.mimeType,
      })),
      plan,
      paperMode,
    },
    onProgress,
  );
}

export function runNupPdfInWorker(
  input: { name: string; bytes: Uint8Array },
  options: NupOptions,
  onProgress?: (p: OperationProgress) => void,
): Promise<NupPdfResult> {
  return runWorkerTask<NupPdfResult>(
    {
      op: 'nup-pdf',
      input: { name: input.name, bytes: input.bytes.slice() },
      options,
    },
    onProgress,
  );
}
