import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { openPdfDocument } from '../lib/pdfjs';

export const LIGHTWEIGHT_PAGE_THRESHOLD = 50;
export const LIGHTWEIGHT_BYTES_THRESHOLD = 50 * 1024 * 1024; // 50 MB
const MAX_RENDER_CONCURRENCY = 2;

export interface PageThumbItem {
  uid: string;
  sourceId: string;
  sourceName: string;
  pageIndex: number; // 0-based index in source PDF
  pageNumber: number; // 1-based display number in source PDF
  baseRotation: number; // 0 | 90 | 180 | 270
  extraRotation: number; // user-added delta rotation: 0 | 90 | 180 | 270
  widthPt: number; // visual width in pt
  heightPt: number; // visual height in pt
  blobUrl: string | null;
}

export interface PageRenderHandle {
  promise: Promise<string | null>;
  cancel: () => void;
}

export interface PdfThumbnailSession {
  sourceId: string;
  fileName: string;
  byteLength: number;
  pageCount: number;
  renderPage: (pageNumber: number, targetWidth?: number) => PageRenderHandle;
  destroy: () => Promise<void>;
}

let thumbUidSeq = 1;

export function revokePageThumbnails(items: PageThumbItem[]): void {
  for (const item of items) {
    if (item.blobUrl) {
      URL.revokeObjectURL(item.blobUrl);
      item.blobUrl = null;
    }
  }
}

/**
 * 開啟 PDF 縮圖工作階段（只讀取頁面中繼資料，不預先繪製任何畫布，大檔載入瞬間完成）
 */
export async function openPdfThumbnailSession(
  bytes: Uint8Array,
  fileName: string,
  sourceId: string,
  options: { signal?: AbortSignal } = {},
): Promise<{ session: PdfThumbnailSession; items: PageThumbItem[] }> {
  const { doc, destroy } = await openPdfDocument(bytes, fileName);
  const items: PageThumbItem[] = [];
  let destroyed = false;

  try {
    const total = doc.numPages;
    for (let pageNum = 1; pageNum <= total; pageNum += 1) {
      if (options.signal?.aborted) {
        await destroy();
        return {
          session: createNoopSession(sourceId, fileName, bytes.byteLength),
          items: [],
        };
      }

      const page = await doc.getPage(pageNum);
      try {
        const baseRotation = ((page.rotate % 360) + 360) % 360;
        const vp = page.getViewport({ scale: 1 });
        items.push({
          uid: `thumb-${thumbUidSeq++}`,
          sourceId,
          sourceName: fileName,
          pageIndex: pageNum - 1,
          pageNumber: pageNum,
          baseRotation,
          extraRotation: 0,
          widthPt: vp.width,
          heightPt: vp.height,
          blobUrl: null,
        });
      } finally {
        page.cleanup();
      }
    }
  } catch (err) {
    await destroy();
    throw err;
  }

  const session: PdfThumbnailSession = {
    sourceId,
    fileName,
    byteLength: bytes.byteLength,
    pageCount: doc.numPages,
    renderPage(pageNumber: number, targetWidth = 150): PageRenderHandle {
      let cancelled = false;
      let activeRenderTask: RenderTask | null = null;
      let canvas: HTMLCanvasElement | null = null;

      const cleanupCanvas = () => {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
          canvas = null;
        }
      };

      const promise = (async (): Promise<string | null> => {
        if (destroyed || cancelled) return null;
        let page: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | null = null;
        try {
          page = await doc.getPage(pageNumber);
          if (destroyed || cancelled) return null;

          const baseVp = page.getViewport({ scale: 1 });
          const scale = Math.min(2, Math.max(0.2, targetWidth / Math.max(1, baseVp.width)));
          const viewport = page.getViewport({ scale });

          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));

          const ctx = canvas.getContext('2d');
          if (!ctx) return null;

          activeRenderTask = page.render({ canvas, canvasContext: ctx, viewport });
          await activeRenderTask.promise;
          activeRenderTask = null;

          if (destroyed || cancelled || !canvas) return null;

          const blob = await new Promise<Blob | null>((resolve) =>
            canvas!.toBlob((result) => resolve(result), 'image/png'),
          );
          if (destroyed || cancelled || !blob) return null;
          return URL.createObjectURL(blob);
        } catch (err) {
          // 取消渲染屬預期行為，靜默忽略
          if (cancelled || destroyed) return null;
          const name = err instanceof Error ? err.name : '';
          if (name === 'RenderingCancelledException') return null;
          return null;
        } finally {
          cleanupCanvas();
          if (page) {
            try {
              page.cleanup();
            } catch {
              // 忽略清理異常
            }
          }
        }
      })();

      return {
        promise,
        cancel() {
          cancelled = true;
          if (activeRenderTask) {
            try {
              activeRenderTask.cancel();
            } catch {
              // 忽略重複取消
            }
            activeRenderTask = null;
          }
          cleanupCanvas();
        },
      };
    },
    async destroy() {
      if (destroyed) return;
      destroyed = true;
      await destroy();
    },
  };

  return { session, items };
}

function createNoopSession(
  sourceId: string,
  fileName: string,
  byteLength: number,
): PdfThumbnailSession {
  return {
    sourceId,
    fileName,
    byteLength,
    pageCount: 0,
    renderPage: () => ({ promise: Promise.resolve(null), cancel: () => {} }),
    destroy: async () => {},
  };
}

export interface PageCardDecoration {
  label?: string;
  badgeText?: string;
  badgeVariant?: 'default' | 'accent' | 'success';
  selected?: boolean;
  dimmed?: boolean;
  actions?: HTMLElement | null;
}

export interface PageThumbnailGridControllerOptions {
  targetWidth?: number;
  draggable?: boolean;
  emptyText?: string;
  getSession: (sourceId: string) => PdfThumbnailSession | undefined;
  getDecoration?: (item: PageThumbItem, index: number, total: number) => PageCardDecoration;
  onSelect?: (item: PageThumbItem, index: number) => void;
  onReorder?: (fromUid: string, toUid: string) => void;
  onThumbnailReady?: (item: PageThumbItem) => void;
}

interface CardDomRefs {
  card: HTMLElement;
  stage: HTMLElement;
  img: HTMLImageElement | null;
  placeholder: HTMLElement | null;
  badge: HTMLElement;
  caption: HTMLElement;
  actionsSlot: HTMLElement;
}

export interface PageThumbnailGridController {
  setItems: (items: PageThumbItem[], options?: { totalBytes?: number; keepMode?: boolean }) => void;
  updateDecorations: () => void;
  ensureThumbnail: (uid: string) => Promise<string | null>;
  isLightweightMode: () => boolean;
  destroy: () => void;
}

function getRotationClass(extraRotation: number): string {
  const norm = ((Math.round(extraRotation / 90) * 90) % 360 + 360) % 360;
  if (norm === 90) return 'thumb-img--rot90';
  if (norm === 180) return 'thumb-img--rot180';
  if (norm === 270) return 'thumb-img--rot270';
  return 'thumb-img--rot0';
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 效能優先的共用頁面縮圖檢視元件：
 * 1. IntersectionObserver 可視區域按需渲染（畫面內 + 上下緩衝頁）
 * 2. 超過 50 頁或 50 MB 自動切為輕量模式（附「開啟縮圖（按需載入）」開關與單頁「預覽此頁」）
 * 3. 限制同時渲染併發數（最多 2 頁），捲出畫面或銷毀時自動取消尚未完成的 RenderTask 並釋放 canvas
 * 4. updateDecorations() 原地更新 CSS transform 與標記，旋轉操作完全不重建 DOM 或重繪畫布
 */
export function createPageThumbnailGrid(
  container: HTMLElement,
  options: PageThumbnailGridControllerOptions,
): PageThumbnailGridController {
  const targetWidth = options.targetWidth ?? 150;
  let items: PageThumbItem[] = [];
  let totalBytes = 0;
  let lightweightMode = false;
  let autoLightweightTriggered = false;
  let destroyed = false;

  const domMap = new Map<string, CardDomRefs>();
  const pendingQueue: string[] = [];
  const queuedSet = new Set<string>();
  const activeRenders = new Map<string, PageRenderHandle>();
  const manualWaiters = new Map<string, Array<(url: string | null) => void>>();

  let observer: IntersectionObserver | null = null;
  let draggedUid: string | null = null;

  function resolveWaiters(uid: string, url: string | null): void {
    const waiters = manualWaiters.get(uid);
    if (!waiters) return;
    manualWaiters.delete(uid);
    for (const fn of waiters) fn(url);
  }

  function cancelPendingOrActive(uid: string): void {
    if (queuedSet.has(uid)) {
      queuedSet.delete(uid);
      const idx = pendingQueue.indexOf(uid);
      if (idx !== -1) pendingQueue.splice(idx, 1);
    }
    const active = activeRenders.get(uid);
    if (active) {
      active.cancel();
      activeRenders.delete(uid);
    }
  }

  function cancelAllRenders(): void {
    pendingQueue.length = 0;
    queuedSet.clear();
    for (const handle of activeRenders.values()) {
      handle.cancel();
    }
    activeRenders.clear();
    for (const uid of Array.from(manualWaiters.keys())) {
      resolveWaiters(uid, null);
    }
  }

  function disconnectObserver(): void {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function mountImageIntoCard(item: PageThumbItem, refs: CardDomRefs): void {
    if (!item.blobUrl) return;
    if (refs.placeholder) {
      refs.placeholder.remove();
      refs.placeholder = null;
    }
    if (!refs.img) {
      const img = document.createElement('img');
      img.alt = `第 ${item.pageNumber} 頁縮圖`;
      img.className = `thumb-card__img ${getRotationClass(item.extraRotation)}`;
      img.src = item.blobUrl;
      refs.stage.prepend(img);
      refs.img = img;
    } else {
      refs.img.src = item.blobUrl;
      refs.img.className = `thumb-card__img ${getRotationClass(item.extraRotation)}`;
    }
    refs.card.classList.remove('thumb-card--lightweight-only');
  }

  function pumpQueue(): void {
    if (destroyed) return;
    while (activeRenders.size < MAX_RENDER_CONCURRENCY && pendingQueue.length > 0) {
      const uid = pendingQueue.shift()!;
      queuedSet.delete(uid);

      const item = items.find((it) => it.uid === uid);
      if (!item) {
        resolveWaiters(uid, null);
        continue;
      }
      if (item.blobUrl) {
        const refs = domMap.get(uid);
        if (refs) mountImageIntoCard(item, refs);
        resolveWaiters(uid, item.blobUrl);
        continue;
      }

      const session = options.getSession(item.sourceId);
      if (!session) {
        resolveWaiters(uid, null);
        continue;
      }

      const handle = session.renderPage(item.pageNumber, targetWidth);
      activeRenders.set(uid, handle);

      void handle.promise.then((blobUrl) => {
        const stillSame = activeRenders.get(uid) === handle;
        if (stillSame) {
          activeRenders.delete(uid);
        }

        if (destroyed) {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
          return;
        }

        if (blobUrl) {
          if (item.blobUrl && item.blobUrl !== blobUrl) {
            URL.revokeObjectURL(item.blobUrl);
          }
          item.blobUrl = blobUrl;
          const refs = domMap.get(uid);
          if (refs) {
            mountImageIntoCard(item, refs);
          }
          options.onThumbnailReady?.(item);
        }

        resolveWaiters(uid, item.blobUrl);
        pumpQueue();
      });
    }
  }

  function enqueueRender(uid: string, priority = false): void {
    if (destroyed) return;
    const item = items.find((it) => it.uid === uid);
    if (!item) return;
    if (item.blobUrl) {
      const refs = domMap.get(uid);
      if (refs) mountImageIntoCard(item, refs);
      resolveWaiters(uid, item.blobUrl);
      return;
    }
    if (activeRenders.has(uid) || queuedSet.has(uid)) return;

    queuedSet.add(uid);
    if (priority) {
      pendingQueue.unshift(uid);
    } else {
      pendingQueue.push(uid);
    }
    pumpQueue();
  }

  function setupObserver(): void {
    disconnectObserver();
    if (lightweightMode || typeof IntersectionObserver === 'undefined') {
      return;
    }

    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const uid = (entry.target as HTMLElement).dataset.uid;
          if (!uid) continue;
          if (entry.isIntersecting) {
            enqueueRender(uid, false);
          } else {
            // 捲出可視緩衝區時取消尚未完成的渲染任務以節省記憶體與 CPU
            if (!manualWaiters.has(uid)) {
              cancelPendingOrActive(uid);
            }
          }
        }
      },
      {
        rootMargin: '250px 0px',
        threshold: 0.01,
      },
    );

    for (const refs of domMap.values()) {
      observer.observe(refs.card);
    }
  }

  function applyDecorationToCard(
    item: PageThumbItem,
    index: number,
    total: number,
    refs: CardDomRefs,
  ): void {
    const deco = options.getDecoration?.(item, index, total) ?? {};
    refs.card.classList.toggle('thumb-card--selected', Boolean(deco.selected));
    refs.card.classList.toggle('thumb-card--dimmed', Boolean(deco.dimmed));
    refs.card.setAttribute('data-testid', `page-thumb-${index}`);

    // 旋轉僅切換 CSS class（零畫布重繪、零 DOM 重建）
    if (refs.img) {
      refs.img.className = `thumb-card__img ${getRotationClass(item.extraRotation)}`;
    } else if (refs.placeholder && lightweightMode) {
      const totalRot = (item.baseRotation + item.extraRotation) % 360;
      const metaEl = refs.placeholder.querySelector('.thumb-lite__meta');
      if (metaEl) {
        metaEl.textContent = `${Math.round(item.widthPt)}×${Math.round(item.heightPt)} pt · ${totalRot}°`;
      }
    }

    if (deco.badgeText) {
      refs.badge.hidden = false;
      refs.badge.className = `thumb-card__badge thumb-card__badge--${deco.badgeVariant ?? 'default'}`;
      refs.badge.textContent = deco.badgeText;
    } else {
      refs.badge.hidden = true;
      refs.badge.textContent = '';
    }

    const captionText = deco.label ?? `第 ${index + 1} 頁`;
    refs.caption.textContent = captionText;
    refs.caption.title = captionText;

    if (deco.actions !== undefined) {
      refs.actionsSlot.replaceChildren();
      if (deco.actions) {
        refs.actionsSlot.hidden = false;
        refs.actionsSlot.append(deco.actions);
      } else {
        refs.actionsSlot.hidden = true;
      }
    }
  }

  function rebuildDom(): void {
    disconnectObserver();
    cancelAllRenders();
    domMap.clear();
    container.replaceChildren();

    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'thumb-grid__empty';
      empty.textContent = options.emptyText ?? '目前沒有頁面可顯示。';
      container.append(empty);
      return;
    }

    // 效能模式控制列（超過門檻自動提醒，平時也可自由切換）
    const modeBar = document.createElement('div');
    modeBar.className = 'thumb-mode-bar';
    modeBar.setAttribute('data-testid', 'thumb-mode-bar');

    const modeMsg = document.createElement('span');
    modeMsg.className = 'thumb-mode-bar__text';
    if (lightweightMode) {
      modeMsg.textContent = autoLightweightTriggered
        ? `文件頁數或體積較大（共 ${items.length} 頁${totalBytes > 0 ? `，${formatMb(totalBytes)}` : ''}），已自動切為輕量模式以維持流暢。`
        : `目前為輕量模式（共 ${items.length} 頁），僅顯示頁面資訊與操作鈕，可單頁預覽或開啟縮圖。`;
    } else {
      modeMsg.textContent = `縮圖按需載入中（共 ${items.length} 頁，僅繪製可視區域附近頁面）`;
    }

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn--secondary btn--sm';
    toggleBtn.setAttribute('data-testid', 'toggle-thumbs-btn');
    toggleBtn.textContent = lightweightMode ? '開啟縮圖（按需載入）' : '切換為輕量模式';
    toggleBtn.addEventListener('click', () => {
      lightweightMode = !lightweightMode;
      rebuildDom();
    });

    modeBar.append(modeMsg, toggleBtn);
    container.append(modeBar);

    const grid = document.createElement('div');
    grid.className = lightweightMode ? 'thumb-grid thumb-grid--lightweight' : 'thumb-grid';
    grid.setAttribute('data-testid', 'page-thumbnail-grid');
    grid.dataset.mode = lightweightMode ? 'lightweight' : 'thumbnails';

    items.forEach((item, index) => {
      const card = document.createElement('article');
      card.className = 'thumb-card';
      if (lightweightMode && !item.blobUrl) {
        card.classList.add('thumb-card--lightweight-only');
      }
      if (options.onSelect) card.classList.add('thumb-card--clickable');
      if (options.draggable) card.draggable = true;
      card.dataset.uid = item.uid;

      if (options.draggable && options.onReorder) {
        card.addEventListener('dragstart', (e) => {
          draggedUid = item.uid;
          card.classList.add('thumb-card--dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', item.uid);
          }
        });
        card.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (draggedUid && draggedUid !== item.uid) {
            card.classList.add('thumb-card--over');
          }
        });
        card.addEventListener('dragleave', () => {
          card.classList.remove('thumb-card--over');
        });
        card.addEventListener('drop', (e) => {
          e.preventDefault();
          card.classList.remove('thumb-card--over');
          if (draggedUid && draggedUid !== item.uid) {
            options.onReorder?.(draggedUid, item.uid);
          }
        });
        card.addEventListener('dragend', () => {
          draggedUid = null;
          card.classList.remove('thumb-card--dragging');
          card.classList.remove('thumb-card--over');
        });
      }

      const stage = document.createElement('div');
      stage.className = 'thumb-card__stage';
      if (options.onSelect) {
        stage.addEventListener('click', () => options.onSelect?.(item, index));
      }

      let img: HTMLImageElement | null = null;
      let placeholder: HTMLElement | null = null;

      if (item.blobUrl) {
        img = document.createElement('img');
        img.src = item.blobUrl;
        img.alt = `第 ${item.pageNumber} 頁縮圖`;
        img.className = `thumb-card__img ${getRotationClass(item.extraRotation)}`;
        stage.append(img);
      } else if (lightweightMode) {
        placeholder = document.createElement('div');
        placeholder.className = 'thumb-lite';

        const numEl = document.createElement('strong');
        numEl.className = 'thumb-lite__num';
        numEl.textContent = `P.${item.pageNumber}`;

        const metaEl = document.createElement('span');
        metaEl.className = 'thumb-lite__meta';
        const totalRot = (item.baseRotation + item.extraRotation) % 360;
        metaEl.textContent = `${Math.round(item.widthPt)}×${Math.round(item.heightPt)} pt · ${totalRot}°`;

        const previewBtn = document.createElement('button');
        previewBtn.type = 'button';
        previewBtn.className = 'btn btn--ghost btn--sm thumb-lite__btn';
        previewBtn.setAttribute('data-testid', `preview-page-${index}`);
        previewBtn.textContent = '預覽此頁';
        previewBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          previewBtn.disabled = true;
          previewBtn.textContent = '載入中...';
          enqueueRender(item.uid, true);
        });

        placeholder.append(numEl, metaEl, previewBtn);
        stage.append(placeholder);
      } else {
        placeholder = document.createElement('span');
        placeholder.className = 'thumb-card__fallback';
        placeholder.textContent = `P.${item.pageNumber}`;
        stage.append(placeholder);
      }

      const badge = document.createElement('span');
      badge.className = 'thumb-card__badge';
      badge.hidden = true;
      stage.append(badge);

      const caption = document.createElement('div');
      caption.className = 'thumb-card__caption';

      const actionsSlot = document.createElement('div');
      actionsSlot.className = 'thumb-card__actions';
      actionsSlot.hidden = true;

      card.append(stage, caption, actionsSlot);

      const refs: CardDomRefs = {
        card,
        stage,
        img,
        placeholder,
        badge,
        caption,
        actionsSlot,
      };
      domMap.set(item.uid, refs);
      applyDecorationToCard(item, index, items.length, refs);
      grid.append(card);
    });

    container.append(grid);
    setupObserver();
  }

  return {
    setItems(nextItems, setOpts = {}) {
      items = nextItems;
      totalBytes = setOpts.totalBytes ?? totalBytes;
      const shouldAutoLight =
        items.length > LIGHTWEIGHT_PAGE_THRESHOLD ||
        totalBytes > LIGHTWEIGHT_BYTES_THRESHOLD;
      autoLightweightTriggered = shouldAutoLight;
      if (!setOpts.keepMode) {
        lightweightMode = shouldAutoLight;
      }
      rebuildDom();
    },
    updateDecorations() {
      items.forEach((item, index) => {
        const refs = domMap.get(item.uid);
        if (refs) {
          applyDecorationToCard(item, index, items.length, refs);
        }
      });
    },
    ensureThumbnail(uid: string): Promise<string | null> {
      const item = items.find((it) => it.uid === uid);
      if (!item) return Promise.resolve(null);
      if (item.blobUrl) return Promise.resolve(item.blobUrl);

      return new Promise<string | null>((resolve) => {
        const list = manualWaiters.get(uid) ?? [];
        list.push(resolve);
        manualWaiters.set(uid, list);
        enqueueRender(uid, true);
      });
    },
    isLightweightMode() {
      return lightweightMode;
    },
    destroy() {
      destroyed = true;
      disconnectObserver();
      cancelAllRenders();
      domMap.clear();
      container.replaceChildren();
    },
  };
}
