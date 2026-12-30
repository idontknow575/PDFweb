import { PdfAppError } from '../types/pdf';
import type { OperationProgress } from './page-ops';
import type {
  CompressLevel,
  CompressPdfResult,
  EncryptPdfOptions,
  EncryptPdfResult,
  RepairPdfResult,
  TargetCompressPdfResult,
  UnlockPdfResult,
} from './qpdf-ops';
import type { QpdfWorkerRequest, QpdfWorkerResponse } from '../workers/qpdf.worker';

interface PendingTask {
  resolve: (data: unknown) => void;
  reject: (err: PdfAppError) => void;
  onProgress?: (p: OperationProgress) => void;
}

let qpdfWorker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingTask>();

function getQpdfWasmUrl(): string {
  return new URL('/vendor/qpdf/qpdf.wasm', window.location.origin).href;
}

function getQpdfWorker(): Worker {
  if (!qpdfWorker) {
    qpdfWorker = new Worker(new URL('../workers/qpdf.worker.ts', import.meta.url), {
      type: 'module',
    });

    qpdfWorker.addEventListener('message', (event: MessageEvent<QpdfWorkerResponse>) => {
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

    qpdfWorker.addEventListener('error', (err) => {
      for (const [id, task] of pending.entries()) {
        pending.delete(id);
        task.reject(
          new PdfAppError({
            code: 'UNKNOWN_ERROR',
            title: 'QPDF 背景引擎發生異常',
            message: err.message || 'QPDF WASM 背景執行緒發生未預期錯誤。',
            suggestion: '請重新整理頁面後再試一次。',
          }),
        );
      }
      qpdfWorker?.terminate();
      qpdfWorker = null;
    });
  }
  return qpdfWorker;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type QpdfPayload = DistributiveOmit<QpdfWorkerRequest, 'id' | 'wasmUrl'>;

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

function runQpdfTask<T>(
  payload: QpdfPayload,
  onProgress?: (p: OperationProgress) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, {
      resolve: (data) => resolve(data as T),
      reject,
      onProgress,
    });
    const worker = getQpdfWorker();
    const transfer = collectTransferBuffers(payload);
    worker.postMessage({ ...payload, id, wasmUrl: getQpdfWasmUrl() }, transfer);
  });
}

export function runEncryptInWorker(
  input: { name: string; bytes: Uint8Array },
  options: EncryptPdfOptions,
  onProgress?: (p: OperationProgress) => void,
): Promise<EncryptPdfResult> {
  return runQpdfTask<EncryptPdfResult>(
    { op: 'encrypt', input: { name: input.name, bytes: input.bytes.slice() }, options },
    onProgress,
  );
}

export function runUnlockInWorker(
  input: { name: string; bytes: Uint8Array },
  password: string,
  onProgress?: (p: OperationProgress) => void,
): Promise<UnlockPdfResult> {
  return runQpdfTask<UnlockPdfResult>(
    { op: 'unlock', input: { name: input.name, bytes: input.bytes.slice() }, password },
    onProgress,
  );
}

export function runRepairInWorker(
  input: { name: string; bytes: Uint8Array },
  onProgress?: (p: OperationProgress) => void,
): Promise<RepairPdfResult> {
  return runQpdfTask<RepairPdfResult>(
    { op: 'repair', input: { name: input.name, bytes: input.bytes.slice() } },
    onProgress,
  );
}

export function runCompressInWorker(
  input: { name: string; bytes: Uint8Array },
  level: CompressLevel,
  onProgress?: (p: OperationProgress) => void,
): Promise<CompressPdfResult> {
  return runQpdfTask<CompressPdfResult>(
    { op: 'compress', input: { name: input.name, bytes: input.bytes.slice() }, level },
    onProgress,
  );
}

export function runTargetCompressInWorker(
  input: { name: string; bytes: Uint8Array },
  targetBytes: number,
  onProgress?: (p: OperationProgress) => void,
): Promise<TargetCompressPdfResult> {
  return runQpdfTask<TargetCompressPdfResult>(
    { op: 'compress-target', input: { name: input.name, bytes: input.bytes.slice() }, targetBytes },
    onProgress,
  );
}
