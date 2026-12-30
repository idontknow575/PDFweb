import type { OfflineState } from '../types/pdf';

export type OfflineScope = 'core' | 'ocr';

type Listener = (state: OfflineState) => void;
type ClearListener = () => void;

const STORAGE_KEY = 'zhimo-pdf-offline-version';
const CACHE_PREFIX = 'zhimo-pdf-';

let state: OfflineState = {
  supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  ready: false,
  updateAvailable: false,
  caching: false,
  completed: 0,
  total: 0,
  cachedBytes: 0,
  totalBytes: 0,
  ocrReady: false,
  ocrCaching: false,
  ocrCompleted: 0,
  ocrTotal: 0,
  ocrBytes: 0,
  version: null,
  error: null,
};

const listeners = new Set<Listener>();
const clearListeners = new Set<ClearListener>();
let initialized = false;
let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

let verifyReqSeq = 1;
const pendingVerifies = new Map<number, (intact: boolean) => void>();

function readStoredVersion(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredVersion(version: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, version);
  } catch {
    // 忽略私密瀏覽器 storage 限制
  }
}

function removeStoredVersion(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略私密瀏覽器 storage 限制
  }
}

function emit(): void {
  const snapshot = { ...state };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function updateState(patch: Partial<OfflineState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getOfflineState(): OfflineState {
  return { ...state };
}

export function subscribeOfflineState(listener: Listener): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeOfflineCleared(listener: ClearListener): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

async function getActiveWorker(): Promise<ServiceWorker | null> {
  if (!state.supported) return null;
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .catch(() => null);
  }
  const reg = await registrationPromise;
  if (!reg) return null;

  if (navigator.serviceWorker.controller) {
    return navigator.serviceWorker.controller;
  }

  const readyReg = await navigator.serviceWorker.ready;
  return readyReg.active || readyReg.waiting || readyReg.installing;
}

function applyStatusPayload(data: Record<string, unknown>, markUpdateFromStored: boolean): void {
  const version: string | null = (data.version as string | null) || null;
  const ready = Boolean(data.ready);
  const stored = readStoredVersion();
  const updateAvailable =
    markUpdateFromStored &&
    !ready &&
    Boolean(data.staleCleared || (stored && version && stored !== version));

  updateState({
    ready,
    updateAvailable,
    caching: false,
    completed: (data.cachedCount as number) || 0,
    total: (data.totalCount as number) || 0,
    totalBytes: (data.totalBytes as number) || 0,
    ocrReady: Boolean(data.ocrReady),
    ocrCaching: false,
    ocrCompleted: (data.ocrCachedCount as number) || 0,
    ocrTotal: (data.ocrTotalCount as number) || 0,
    ocrBytes: (data.ocrBytes as number) || 0,
    version,
    error: null,
  });

  if (ready && version) {
    writeStoredVersion(version);
  }
}

export async function initOfflineSupport(): Promise<void> {
  if (initialized || !state.supported) return;
  initialized = true;

  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data || {};
    switch (data.type) {
      case 'OFFLINE_STATUS':
        applyStatusPayload(data, true);
        break;
      case 'VERIFY_RESULT': {
        const reqId = data.requestId as number | undefined;
        const intact = Boolean(data.intact);
        if (intact) {
          applyStatusPayload(data, false);
        }
        if (reqId && pendingVerifies.has(reqId)) {
          const resolve = pendingVerifies.get(reqId)!;
          pendingVerifies.delete(reqId);
          resolve(intact);
        }
        break;
      }
      case 'PRECACHE_PROGRESS':
        if (data.scope === 'ocr') {
          updateState({
            ocrCaching: true,
            ocrCompleted: data.completed || 0,
            ocrTotal: data.total || 0,
            ocrBytes: data.totalBytes || state.ocrBytes,
            error: null,
          });
        } else {
          updateState({
            caching: true,
            completed: data.completed || 0,
            total: data.total || 0,
            cachedBytes: data.cachedBytes || 0,
            totalBytes: data.totalBytes || 0,
            error: null,
          });
        }
        break;
      case 'PRECACHE_COMPLETE': {
        const isOcrScope = data.scope === 'ocr';
        updateState({
          ready: Boolean(data.ready),
          updateAvailable: false,
          caching: isOcrScope ? state.caching : false,
          completed: data.cachedCount ?? data.totalCount ?? 0,
          total: data.totalCount ?? state.total,
          cachedBytes: data.totalBytes ?? state.totalBytes,
          totalBytes: data.totalBytes ?? state.totalBytes,
          ocrReady: Boolean(data.ocrReady),
          ocrCaching: isOcrScope ? false : state.ocrCaching,
          ocrCompleted: data.ocrCachedCount ?? state.ocrCompleted,
          ocrTotal: data.ocrTotalCount ?? state.ocrTotal,
          ocrBytes: data.ocrBytes ?? state.ocrBytes,
          version: data.version || state.version,
          error: null,
        });
        if (data.ready && data.version) {
          writeStoredVersion(data.version);
        }
        break;
      }
      case 'OFFLINE_CLEARED':
        removeStoredVersion();
        applyStatusPayload(data, false);
        for (const cb of clearListeners) {
          cb();
        }
        break;
      case 'PRECACHE_ERROR': {
        const isOcrScope = data.scope === 'ocr';
        updateState({
          caching: isOcrScope ? state.caching : false,
          ocrCaching: isOcrScope ? false : state.ocrCaching,
          error: data.message || '無法完成離線快取，請稍後再試。',
        });
        break;
      }
      default:
        break;
    }
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const ctrl = navigator.serviceWorker.controller;
    if (ctrl) {
      ctrl.postMessage({ type: 'CHECK_OFFLINE_STATUS' });
    }
  });

  const worker = await getActiveWorker();
  if (worker) {
    worker.postMessage({ type: 'CHECK_OFFLINE_STATUS' });
  }
}

export async function startOfflinePrecache(): Promise<void> {
  if (!state.supported) {
    updateState({ error: '目前的瀏覽器環境不支援 Service Worker 離線快取。' });
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    updateState({ error: '目前處於離線狀態，請連線後再下載或更新離線元件。' });
    return;
  }

  updateState({ caching: true, error: null, completed: 0, total: 0 });
  const worker = await getActiveWorker();
  if (!worker) {
    updateState({
      caching: false,
      error: '離線快取元件尚未啟動，請重新整理頁面後再試一次。',
    });
    return;
  }

  worker.postMessage({ type: 'PRECACHE_CORE' });
}

export async function startOcrOfflinePrecache(): Promise<void> {
  if (!state.supported) {
    updateState({ error: '目前的瀏覽器環境不支援 Service Worker 離線快取。' });
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    updateState({ error: '目前處於離線狀態，請連線後再下載 OCR 語言包。' });
    return;
  }

  updateState({ ocrCaching: true, error: null, ocrCompleted: 0 });
  const worker = await getActiveWorker();
  if (!worker) {
    updateState({
      ocrCaching: false,
      error: '離線快取元件尚未啟動，請重新整理頁面後再試一次。',
    });
    return;
  }

  worker.postMessage({ type: 'PRECACHE_OCR' });
}

/**
 * 背景靜默核對 Cache Storage 完整性（不閃回下載狀態）：
 * - 若完整就緒回傳 true
 * - 若偵測到缺檔或有新版，SW 會自動觸發補抓並回傳 false
 */
export async function verifyOfflineCategorySilently(scope: OfflineScope): Promise<boolean> {
  const worker = await getActiveWorker();
  if (!worker) return false;

  const requestId = verifyReqSeq++;
  return new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => {
      if (pendingVerifies.has(requestId)) {
        pendingVerifies.delete(requestId);
        resolve(scope === 'ocr' ? state.ocrReady : state.ready);
      }
    }, 5000);

    pendingVerifies.set(requestId, (intact) => {
      window.clearTimeout(timer);
      resolve(intact);
    });

    worker.postMessage({ type: 'VERIFY_OFFLINE_CATEGORY', scope, requestId });
  });
}

/**
 * 清除本站所有 Cache Storage 並重置離線快取狀態
 */
export async function clearAllOfflineCache(): Promise<void> {
  removeStoredVersion();

  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith(CACHE_PREFIX)).map((n) => caches.delete(n)),
      );
    } catch {
      // 繼續透過 SW 同步狀態
    }
  }

  const worker = await getActiveWorker();
  if (worker) {
    worker.postMessage({ type: 'CLEAR_OFFLINE_CACHE' });
  } else {
    updateState({
      ready: false,
      ocrReady: false,
      updateAvailable: false,
      caching: false,
      ocrCaching: false,
      completed: 0,
      cachedBytes: 0,
      ocrCompleted: 0,
      error: null,
    });
    for (const cb of clearListeners) {
      cb();
    }
  }
}
