import createQpdfModule from '@neslinesli93/qpdf-wasm';
import {
  compressPdfToTargetSizeWithQpdf,
  compressPdfWithQpdf,
  encryptPdfWithQpdf,
  repairPdfWithQpdf,
  unlockPdfWithQpdf,
  type CompressLevel,
  type EncryptPdfOptions,
  type QpdfModuleInstance,
} from '../lib/qpdf-ops';
import { classifyPdfError } from '../lib/pdf-validation';
import { PdfAppError, type PdfErrorCode } from '../types/pdf';

export type QpdfWorkerRequest =
  | {
      id: number;
      op: 'encrypt';
      wasmUrl: string;
      input: { name: string; bytes: Uint8Array };
      options: EncryptPdfOptions;
    }
  | {
      id: number;
      op: 'unlock';
      wasmUrl: string;
      input: { name: string; bytes: Uint8Array };
      password: string;
    }
  | {
      id: number;
      op: 'repair';
      wasmUrl: string;
      input: { name: string; bytes: Uint8Array };
    }
  | {
      id: number;
      op: 'compress';
      wasmUrl: string;
      input: { name: string; bytes: Uint8Array };
      level: CompressLevel;
    }
  | {
      id: number;
      op: 'compress-target';
      wasmUrl: string;
      input: { name: string; bytes: Uint8Array };
      targetBytes: number;
    };

export interface SerializedQpdfError {
  code: PdfErrorCode;
  title: string;
  message: string;
  suggestion: string;
  fileName?: string;
}

export type QpdfWorkerResponse =
  | { id: number; type: 'progress'; percent: number; label: string }
  | { id: number; type: 'result'; data: unknown }
  | { id: number; type: 'error'; error: SerializedQpdfError };

let cachedWasmBinary: Uint8Array | null = null;
let wasmFetchPromise: Promise<Uint8Array> | null = null;

async function getWasmBinary(wasmUrl: string): Promise<Uint8Array> {
  if (cachedWasmBinary) return cachedWasmBinary;
  if (!wasmFetchPromise) {
    wasmFetchPromise = fetch(wasmUrl)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`無法載入 QPDF WebAssembly 元件（HTTP ${res.status}）`);
        }
        cachedWasmBinary = new Uint8Array(await res.arrayBuffer());
        return cachedWasmBinary;
      })
      .finally(() => {
        wasmFetchPromise = null;
      });
  }
  return wasmFetchPromise;
}

function makeQpdfFactory(wasmUrl: string) {
  return async (): Promise<QpdfModuleInstance> => {
    const wasmBinary = await getWasmBinary(wasmUrl);
    // 每次呼叫建立獨立實例並於結束後回收，避免 MEMFS 與 C++ 全域狀態殘留
    const instance = await (
      createQpdfModule as unknown as (opts: {
        wasmBinary: Uint8Array;
        locateFile: () => string;
        noInitialRun: boolean;
      }) => Promise<QpdfModuleInstance>
    )({
      wasmBinary: wasmBinary.slice(),
      locateFile: () => wasmUrl,
      noInitialRun: true,
    });
    return instance;
  };
}

function post(msg: QpdfWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, { transfer });
}

self.addEventListener('message', async (event: MessageEvent<QpdfWorkerRequest>) => {
  const req = event.data;
  const onProgress = (percent: number, label: string) => {
    post({ id: req.id, type: 'progress', percent, label });
  };

  try {
    onProgress(5, '正在按需初始化 QPDF WASM 引擎...');
    const factory = makeQpdfFactory(req.wasmUrl);

    if (req.op === 'encrypt') {
      const result = await encryptPdfWithQpdf(factory, req.input, req.options, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'unlock') {
      const result = await unlockPdfWithQpdf(factory, req.input, req.password, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'repair') {
      const result = await repairPdfWithQpdf(factory, req.input, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'compress') {
      const result = await compressPdfWithQpdf(factory, req.input, req.level, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'compress-target') {
      const result = await compressPdfToTargetSizeWithQpdf(
        factory,
        req.input,
        req.targetBytes,
        (p) => onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }
  } catch (err) {
    const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, req.input?.name);
    post({
      id: req.id,
      type: 'error',
      error: {
        code: appErr.code,
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
        fileName: appErr.fileName,
      },
    });
  }
});
