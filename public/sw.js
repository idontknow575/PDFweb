// 紙墨 PDF — Service Worker（嚴格按需寫入 Cache Storage，隨每次建置自動更新版本）
const BUILD_VERSION = '__ZHIMO_BUILD_VERSION__';
const FULL_CACHE = BUILD_VERSION;
const MANIFEST_URL = './offline-manifest.json';
const CACHE_PREFIX = 'zhimo-pdf-';

function resolveScopedUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

function isOcrAsset(url) {
  return typeof url === 'string' && url.includes('/ocr/');
}

// 嚴格按需寫入規則：安裝階段不預先建立或寫入任何 Cache Storage
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // 自動淘汰與目前建置版本不相符的舊版快取，避免新舊雜湊錯位
      const allNames = await caches.keys();
      let removedOldCache = false;
      await Promise.all(
        allNames
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== FULL_CACHE)
          .map((name) => {
            removedOldCache = true;
            return caches.delete(name);
          }),
      );

      await self.clients.claim();

      if (removedOldCache) {
        const status = await checkOfflineStatus();
        await broadcast({
          type: 'OFFLINE_STATUS',
          ...status,
          staleCleared: true,
        });
      }
    })(),
  );
});

async function broadcast(payload) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage(payload);
  }
}

async function readManifest({ allowNetwork = false } = {}) {
  const absManifest = resolveScopedUrl(MANIFEST_URL);

  // 若已有目前建置版本的離線快取，優先讀快取（離線零紅字）
  if (!allowNetwork && (await caches.has(FULL_CACHE))) {
    const fullCache = await caches.open(FULL_CACHE);
    const fromFull = await fullCache.match(absManifest);
    if (fromFull) {
      return await fromFull.json();
    }
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (await caches.has(FULL_CACHE)) {
      const fullCache = await caches.open(FULL_CACHE);
      const fromFull = await fullCache.match(absManifest);
      if (fromFull) return await fromFull.json();
    }
    return null;
  }

  try {
    // 僅讀取 JSON 取得檔案與預估大小資訊，絕不於使用者點擊下載前寫入 Cache Storage
    const res = await fetch(absManifest, { cache: 'no-cache' });
    if (res.ok) {
      return await res.json();
    }
  } catch {
    if (await caches.has(FULL_CACHE)) {
      const fullCache = await caches.open(FULL_CACHE);
      const fromFull = await fullCache.match(absManifest);
      if (fromFull) return await fromFull.json();
    }
  }
  return null;
}

async function checkOfflineStatus({ allowNetworkManifest = false } = {}) {
  const manifest = await readManifest({ allowNetwork: allowNetworkManifest });
  if (!manifest || !Array.isArray(manifest.files)) {
    return {
      ready: false,
      ocrReady: false,
      version: BUILD_VERSION.startsWith('__') ? null : BUILD_VERSION,
      cachedCount: 0,
      totalCount: 0,
      totalBytes: 0,
      ocrCachedCount: 0,
      ocrTotalCount: 0,
      ocrBytes: 0,
    };
  }

  const coreFiles = manifest.files.filter((f) => !isOcrAsset(f.url));
  const ocrFiles = manifest.files.filter((f) => isOcrAsset(f.url));
  const coreBytes =
    (manifest.categories && manifest.categories.core && manifest.categories.core.totalBytes) ||
    coreFiles.reduce((s, f) => s + (f.bytes || 0), 0);
  const ocrBytes =
    (manifest.categories && manifest.categories.ocr && manifest.categories.ocr.totalBytes) ||
    ocrFiles.reduce((s, f) => s + (f.bytes || 0), 0);

  // 未下載過時不呼叫 caches.open()，維持 Cache Storage 完全空白
  const hasCache = await caches.has(manifest.version);
  if (!hasCache) {
    return {
      ready: false,
      ocrReady: false,
      version: manifest.version,
      cachedCount: 0,
      totalCount: coreFiles.length,
      totalBytes: coreBytes,
      ocrCachedCount: 0,
      ocrTotalCount: ocrFiles.length,
      ocrBytes,
    };
  }

  const cache = await caches.open(manifest.version);
  const hasManifest = Boolean(await cache.match(resolveScopedUrl(MANIFEST_URL)));
  const keys = await cache.keys();
  const cachedPaths = new Set(keys.map((req) => new URL(req.url).pathname));

  let coreCachedCount = 0;
  for (const item of coreFiles) {
    const resolved = new URL(item.url, self.registration.scope).pathname;
    if (cachedPaths.has(resolved)) {
      coreCachedCount += 1;
    }
  }

  let ocrCachedCount = 0;
  for (const item of ocrFiles) {
    const resolved = new URL(item.url, self.registration.scope).pathname;
    if (cachedPaths.has(resolved)) {
      ocrCachedCount += 1;
    }
  }

  return {
    ready: hasManifest && coreCachedCount >= coreFiles.length && coreFiles.length > 0,
    ocrReady: hasManifest && ocrFiles.length > 0 && ocrCachedCount >= ocrFiles.length,
    version: manifest.version,
    cachedCount: coreCachedCount,
    totalCount: coreFiles.length,
    totalBytes: coreBytes,
    ocrCachedCount,
    ocrTotalCount: ocrFiles.length,
    ocrBytes,
  };
}

async function precacheCategory(scope = 'core') {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await broadcast({
      type: 'PRECACHE_ERROR',
      scope,
      message: '目前處於離線狀態，請連線後再下載離線元件。',
    });
    return;
  }

  let manifest;
  try {
    manifest = await readManifest({ allowNetwork: true });
    if (!manifest || !Array.isArray(manifest.files)) {
      throw new Error('無法取得離線資源清單');
    }
  } catch (err) {
    await broadcast({
      type: 'PRECACHE_ERROR',
      scope,
      message: err instanceof Error ? err.message : '無法下載離線資源清單',
    });
    return;
  }

  const files =
    scope === 'ocr'
      ? manifest.files.filter((f) => isOcrAsset(f.url))
      : manifest.files.filter((f) => !isOcrAsset(f.url));
  const total = files.length;
  const totalBytes = files.reduce((sum, f) => sum + (f.bytes || 0), 0);

  // 若偵測到遠端清單版本與目前運行中的 Service Worker 不同，觸發背景更新
  const isVersionMismatch = !BUILD_VERSION.startsWith('__') && manifest.version !== FULL_CACHE;
  if (isVersionMismatch && self.registration && typeof self.registration.update === 'function') {
    void self.registration.update().catch(() => {});
  }

  const cache = await caches.open(manifest.version);
  const manifestReq = new Request(resolveScopedUrl(MANIFEST_URL));
  const hadManifestBefore = Boolean(await cache.match(manifestReq));

  let completed = 0;
  let cachedBytes = 0;
  const concurrency = 6;
  let cursor = 0;

  async function worker() {
    while (cursor < files.length) {
      const idx = cursor;
      cursor += 1;
      const item = files[idx];
      const absUrl = new URL(item.url, self.registration.scope);

      if (absUrl.origin !== self.location.origin) {
        throw new Error(`拒絕快取非同源資源：${absUrl.href}`);
      }

      const existing = await cache.match(absUrl.href);
      if (!existing) {
        const response = await fetch(absUrl.href, { cache: 'no-cache' });
        if (!response.ok) {
          throw new Error(`下載離線檔案失敗：${item.url}（HTTP ${response.status}）`);
        }
        await cache.put(absUrl.href, response.clone());
      }

      completed += 1;
      cachedBytes += item.bytes || 0;
      if (completed === total || completed % 4 === 0) {
        await broadcast({
          type: 'PRECACHE_PROGRESS',
          scope,
          completed,
          total,
          cachedBytes,
          totalBytes,
        });
      }
    }
  }

  try {
    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () =>
      worker(),
    );
    await Promise.all(workers);

    // 所有目標檔案成功寫入後，最後一步才寫入 offline-manifest.json 標記該快取桶完整就緒
    await cache.put(
      manifestReq,
      new Response(JSON.stringify(manifest), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }),
    );

    // 清理舊版本快取；若新 SW 尚未 activate，保留目前運行中的 FULL_CACHE 避免離線 503 白畫面
    const allNames = await caches.keys();
    await Promise.all(
      allNames
        .filter(
          (name) =>
            name.startsWith(CACHE_PREFIX) &&
            name !== manifest.version &&
            name !== FULL_CACHE,
        )
        .map((name) => caches.delete(name)),
    );

    const status = await checkOfflineStatus();
    await broadcast({
      type: 'PRECACHE_COMPLETE',
      scope,
      ...status,
    });
  } catch (err) {
    // 若為全新快取桶且中途失敗，清除半殘快取避免污染
    if (!hadManifestBefore) {
      await caches.delete(manifest.version).catch(() => {});
    }
    await broadcast({
      type: 'PRECACHE_ERROR',
      scope,
      message: err instanceof Error ? err.message : '離線快取建立失敗',
    });
  }
}

/**
 * 背景靜默核對 Cache Storage 完整性（不閃回下載態）；
 * 僅在真的缺檔或偵測到新版 manifest 時才自動補抓
 */
async function verifyCategory(scope = 'core', requestId, source) {
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  const status = await checkOfflineStatus({ allowNetworkManifest: isOnline });
  const isIntact = scope === 'ocr' ? status.ocrReady : status.ready;

  if (isIntact || !isOnline) {
    const payload = {
      type: 'VERIFY_RESULT',
      requestId,
      scope,
      intact: isIntact,
      ...status,
    };
    if (source && 'postMessage' in source) {
      source.postMessage(payload);
    } else {
      await broadcast(payload);
    }
    return;
  }

  // 偵測到缺檔或新版 → 回覆 intact: false 並自動補抓
  const payload = {
    type: 'VERIFY_RESULT',
    requestId,
    scope,
    intact: false,
    ...status,
  };
  if (source && 'postMessage' in source) {
    source.postMessage(payload);
  } else {
    await broadcast(payload);
  }
  await precacheCategory(scope);
}

async function clearAllOfflineCaches() {
  const allNames = await caches.keys();
  await Promise.all(
    allNames.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)),
  );
  const status = await checkOfflineStatus();
  await broadcast({
    type: 'OFFLINE_CLEARED',
    ...status,
  });
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'PRECACHE_ALL' || data.type === 'PRECACHE_CORE') {
    event.waitUntil(precacheCategory('core'));
  } else if (data.type === 'PRECACHE_OCR') {
    event.waitUntil(precacheCategory('ocr'));
  } else if (data.type === 'VERIFY_OFFLINE_CATEGORY') {
    event.waitUntil(verifyCategory(data.scope || 'core', data.requestId, event.source));
  } else if (data.type === 'CLEAR_OFFLINE_CACHE') {
    event.waitUntil(clearAllOfflineCaches());
  } else if (data.type === 'CHECK_OFFLINE_STATUS') {
    event.waitUntil(
      checkOfflineStatus().then((status) => {
        if (event.source && 'postMessage' in event.source) {
          event.source.postMessage({ type: 'OFFLINE_STATUS', ...status });
        } else {
          return broadcast({ type: 'OFFLINE_STATUS', ...status });
        }
      }),
    );
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      // 僅在使用者已完成下載且快取桶含完整 offline-manifest.json 標記時才讀取 Cache Storage
      if (await caches.has(FULL_CACHE)) {
        const fullCache = await caches.open(FULL_CACHE);
        const hasManifest = await fullCache.match(resolveScopedUrl(MANIFEST_URL));
        if (hasManifest) {
          const fromFull = await fullCache.match(request, { ignoreSearch: false });
          if (fromFull) return fromFull;

          if (request.mode === 'navigate') {
            const indexUrl = resolveScopedUrl('./index.html');
            const rootUrl = resolveScopedUrl('./');
            const indexCached =
              (await fullCache.match(indexUrl)) || (await fullCache.match(rootUrl));
            if (indexCached) return indexCached;
          }
        }
      }

      try {
        return await fetch(request);
      } catch {
        return new Response('目前處於離線狀態，且此資源尚未快取。請連線後按「準備離線使用」。', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })(),
  );
});
