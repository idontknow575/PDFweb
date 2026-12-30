import { UI_COPY } from '../content/ui-copy';
import {
  startOcrOfflinePrecache,
  startOfflinePrecache,
  subscribeOfflineCleared,
  verifyOfflineCategorySilently,
  type OfflineScope,
} from '../lib/offline';

export interface OfflineButtonController {
  slot: HTMLElement;
  button: HTMLButtonElement;
  /** 傳入目前是否已就緒，若處於已確認／爆炸／已炸毀狀態則由控制器接管畫面，回傳 true 代表呼叫端不應覆寫按鈕文字 */
  syncReadyState: (isReady: boolean, isBusy: boolean) => boolean;
  reset: () => void;
  destroy: () => void;
}

const SHATTER_HIDE_MS = 110;
const SMOKE_DISSIPATE_MS = 960;
const SHARD_COUNT = 18;

/**
 * 離線快取按鈕互動＋連點小爆炸彩蛋控制器（純 CSS class / data-heat 屬性驅動，零 inline style）
 * - 未下載時：執行下載
 * - 已下載第 1 次點擊：靜默核對 Cache Storage 完整性，完整時純顯示「已確認」並加深 1 階
 * - 第 2–5 次點擊：逐階加深顏色（data-heat="2".."5"），第 4–5 階附帶微震動
 * - 第 6 次點擊：觸發短暫閃光＋碎屑飛散爆炸動畫後炸毀消失（不顯示任何文字，不刪除實際快取）
 */
export function createOfflineEasterEggButton(options: {
  scope: OfflineScope;
  className: string;
  testId: string;
}): OfflineButtonController {
  const slot = document.createElement('span');
  slot.className = 'offline-btn-slot';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = options.className;
  button.setAttribute('data-testid', options.testId);
  slot.append(button);

  let currentReady = false;
  let currentBusy = false;
  let confirmedStage = 0; // 0 = 正常就緒, 1..5 = 已確認並逐階加深
  let verifying = false;
  let exploding = false;
  let destroyed = false;
  let shatterTimer: number | null = null;
  let boomTimer: number | null = null;
  let activeBurst: HTMLElement | null = null;

  function applyConfirmedAppearance(): void {
    button.disabled = false;
    button.classList.remove('offline-btn--busy', 'offline-btn--error', 'offline-btn--update');
    button.classList.add('offline-btn--ready', 'offline-btn--confirmed');
    button.setAttribute('data-heat', String(confirmedStage));
    button.replaceChildren(document.createTextNode(UI_COPY.header.offlineConfirmed));
    button.removeAttribute('title');
  }

  function triggerExplosion(): void {
    if (exploding || destroyed) return;
    exploding = true;
    button.disabled = true;
    button.classList.add('offline-btn--exploding');

    const burst = document.createElement('span');
    burst.className = 'boom-burst';
    burst.setAttribute('aria-hidden', 'true');
    burst.setAttribute('data-testid', `${options.testId}-explosion`);

    // 兩道深色／暖橘色同心衝擊波（無刺眼閃光、無整頁螢幕震動）
    const wave1 = document.createElement('span');
    wave1.className = 'boom-wave boom-wave--dark';
    const wave2 = document.createElement('span');
    wave2.className = 'boom-wave boom-wave--amber';

    // 原位微焦痕與淡煙（1 秒內自然散去）
    const scorch = document.createElement('span');
    scorch.className = 'boom-scorch';
    const smoke1 = document.createElement('span');
    smoke1.className = 'boom-smoke boom-smoke--a';
    const smoke2 = document.createElement('span');
    smoke2.className = 'boom-smoke boom-smoke--b';

    burst.append(wave1, wave2, scorch, smoke1, smoke2);

    // 18 片大小不一的碎片高速飛散並帶旋轉墜落
    const shardsWrap = document.createElement('span');
    shardsWrap.className = 'boom-shards';
    for (let i = 0; i < SHARD_COUNT; i += 1) {
      const shard = document.createElement('span');
      shard.className = 'boom-shard';
      shardsWrap.append(shard);
    }
    burst.append(shardsWrap);

    activeBurst = burst;
    slot.append(burst);

    // 按鈕本體瞬間碎裂消失
    shatterTimer = window.setTimeout(() => {
      shatterTimer = null;
      button.hidden = true;
    }, SHATTER_HIDE_MS);

    // 淡煙與微焦痕於 ~1 秒內散盡後收除整個容器
    boomTimer = window.setTimeout(() => {
      boomTimer = null;
      if (activeBurst) {
        activeBurst.remove();
        activeBurst = null;
      }
      exploding = false;
      destroyed = true;
      button.hidden = true;
      slot.hidden = true;
    }, SMOKE_DISSIPATE_MS);
  }

  function reset(): void {
    if (shatterTimer !== null) {
      window.clearTimeout(shatterTimer);
      shatterTimer = null;
    }
    if (boomTimer !== null) {
      window.clearTimeout(boomTimer);
      boomTimer = null;
    }
    if (activeBurst) {
      activeBurst.remove();
      activeBurst = null;
    }
    confirmedStage = 0;
    verifying = false;
    exploding = false;
    destroyed = false;
    button.hidden = false;
    slot.hidden = false;
    button.removeAttribute('data-heat');
    button.classList.remove('offline-btn--confirmed', 'offline-btn--exploding');
  }

  button.addEventListener('click', () => {
    if (currentBusy || verifying || exploding || destroyed) return;

    if (!currentReady) {
      reset();
      if (options.scope === 'ocr') {
        void startOcrOfflinePrecache();
      } else {
        void startOfflinePrecache();
      }
      return;
    }

    // 已就緒後的第 1 次點擊：背景靜默核對快取完整性（絕不閃回下載態）
    if (confirmedStage === 0) {
      verifying = true;
      void verifyOfflineCategorySilently(options.scope)
        .then((intact) => {
          verifying = false;
          if (!intact || destroyed || exploding) return;
          confirmedStage = 1;
          applyConfirmedAppearance();
        })
        .catch(() => {
          verifying = false;
        });
      return;
    }

    // 第 2–5 次點擊：逐階加深顏色（第 4–5 階搭配微震動）
    if (confirmedStage < 5) {
      confirmedStage += 1;
      applyConfirmedAppearance();
      return;
    }

    // 第 6 次點擊：觸發小爆炸並炸毀按鈕（僅影響畫面按鈕，不影響實際快取）
    triggerExplosion();
  });

  const unsubscribeClear = subscribeOfflineCleared(() => {
    reset();
  });

  return {
    slot,
    button,
    syncReadyState(isReady: boolean, isBusy: boolean): boolean {
      currentReady = isReady;
      currentBusy = isBusy;

      if (!isReady || isBusy) {
        if (confirmedStage > 0 || destroyed || exploding) {
          reset();
        }
        return false;
      }

      if (destroyed) {
        button.hidden = true;
        slot.hidden = true;
        return true;
      }

      if (exploding) {
        return true;
      }

      if (confirmedStage > 0) {
        applyConfirmedAppearance();
        return true;
      }

      button.removeAttribute('data-heat');
      button.classList.remove('offline-btn--confirmed', 'offline-btn--exploding');
      return false;
    },
    reset,
    destroy() {
      if (shatterTimer !== null) {
        window.clearTimeout(shatterTimer);
        shatterTimer = null;
      }
      if (boomTimer !== null) {
        window.clearTimeout(boomTimer);
        boomTimer = null;
      }
      unsubscribeClear();
    },
  };
}
