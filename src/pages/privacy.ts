import { createIcon } from '../components/icons';
import { createOfflineEasterEggButton } from '../components/offline-button-easter-egg';
import { UI_COPY } from '../content/ui-copy';
import { formatFileSize } from '../lib/pdf-validation';
import { clearAllOfflineCache, subscribeOfflineState } from '../lib/offline';

export function renderPrivacyPage(): { element: HTMLElement; cleanup: () => void } {
  const page = document.createElement('div');
  page.className = 'page-privacy';

  const backLink = document.createElement('a');
  backLink.href = '#/';
  backLink.className = 'back-link';
  backLink.append(createIcon('back', 'icon icon--sm'));
  const backText = document.createElement('span');
  backText.textContent = UI_COPY.common.backHome;
  backLink.append(backText);

  const header = document.createElement('header');
  header.className = 'privacy-header';

  const h1 = document.createElement('h1');
  h1.className = 'privacy-header__title';
  h1.textContent = UI_COPY.privacy.title;

  const lead = document.createElement('p');
  lead.className = 'privacy-header__lead';
  lead.textContent = UI_COPY.privacy.lead;

  header.append(backLink, h1, lead);

  // 主畫面：精簡 3 步驟斷網驗證
  const offlineCard = document.createElement('section');
  offlineCard.className = 'verify-section';

  const offTitle = document.createElement('h2');
  offTitle.className = 'verify-section__title';
  offTitle.textContent = UI_COPY.privacy.stepsTitle;

  const offSteps = document.createElement('ol');
  offSteps.className = 'verify-steps';
  UI_COPY.privacy.steps.forEach((step) => {
    const li = document.createElement('li');
    li.textContent = step;
    offSteps.append(li);
  });

  const offlineActionRow = document.createElement('div');
  offlineActionRow.className = 'verify-offline-box';

  const btnGroup = document.createElement('div');
  btnGroup.className = 'verify-offline-box__buttons';

  const offlineCtrl = createOfflineEasterEggButton({
    scope: 'core',
    className: 'btn btn--primary',
    testId: 'privacy-offline-btn',
  });
  const offlineBtn = offlineCtrl.button;

  const offlineOcrCtrl = createOfflineEasterEggButton({
    scope: 'ocr',
    className: 'btn btn--secondary',
    testId: 'privacy-offline-ocr-btn',
  });
  const offlineOcrBtn = offlineOcrCtrl.button;
  offlineOcrCtrl.slot.hidden = true;

  const clearCacheBtn = document.createElement('button');
  clearCacheBtn.type = 'button';
  clearCacheBtn.className = 'btn btn--ghost';
  clearCacheBtn.setAttribute('data-testid', 'clear-offline-cache-btn');
  clearCacheBtn.textContent = UI_COPY.privacy.clearCacheBtn;
  clearCacheBtn.hidden = true;
  clearCacheBtn.addEventListener('click', () => {
    clearCacheBtn.disabled = true;
    void clearAllOfflineCache().finally(() => {
      clearCacheBtn.disabled = false;
    });
  });

  btnGroup.append(offlineCtrl.slot, offlineOcrCtrl.slot, clearCacheBtn);

  const offlineMetaWrap = document.createElement('div');
  offlineMetaWrap.className = 'verify-offline-box__info';

  const offlineMeta = document.createElement('p');
  offlineMeta.className = 'verify-offline-box__meta';
  offlineMeta.setAttribute('data-testid', 'privacy-offline-meta');

  const offlineCacheNote = document.createElement('p');
  offlineCacheNote.className = 'verify-offline-box__hint';
  offlineCacheNote.setAttribute('data-testid', 'offline-cache-hint');
  offlineCacheNote.textContent = UI_COPY.privacy.cacheNote;

  offlineMetaWrap.append(offlineMeta, offlineCacheNote);
  offlineActionRow.append(btnGroup, offlineMetaWrap);

  const unsubscribe = subscribeOfflineState((s) => {
    if (!s.supported) {
      offlineCtrl.reset();
      offlineBtn.disabled = true;
      offlineBtn.textContent = UI_COPY.privacy.unsupportedBtn;
      offlineOcrCtrl.slot.hidden = true;
      clearCacheBtn.hidden = true;
      offlineMeta.textContent = UI_COPY.privacy.unsupportedMeta;
      return;
    }

    const hasAnyCache = s.ready || s.ocrReady || s.completed > 0 || s.ocrCompleted > 0;
    clearCacheBtn.hidden = !hasAnyCache || s.caching || s.ocrCaching;

    // 選用 OCR 語言包按鈕（獨立彩蛋狀態）
    if (s.ocrBytes > 0) {
      const ocrOwned = offlineOcrCtrl.syncReadyState(s.ocrReady, s.ocrCaching);
      if (!ocrOwned) {
        offlineOcrCtrl.slot.hidden = false;
        offlineOcrBtn.hidden = false;
        if (s.ocrCaching) {
          offlineOcrBtn.disabled = true;
          offlineOcrBtn.textContent = UI_COPY.privacy.ocrDownloadingBtn(
            s.ocrCompleted,
            s.ocrTotal || '...',
          );
        } else if (s.ocrReady) {
          offlineOcrBtn.disabled = false;
          offlineOcrBtn.textContent = UI_COPY.privacy.ocrReadyBtn;
        } else {
          offlineOcrBtn.disabled = false;
          offlineOcrBtn.textContent = UI_COPY.privacy.ocrAddBtn(formatFileSize(s.ocrBytes));
        }
      }
    } else {
      offlineOcrCtrl.slot.hidden = true;
    }

    // 基礎離線按鈕（獨立彩蛋狀態）
    const coreOwned = offlineCtrl.syncReadyState(s.ready, s.caching);
    if (!coreOwned) {
      offlineCtrl.slot.hidden = false;
      offlineBtn.hidden = false;
      if (s.caching) {
        offlineBtn.disabled = true;
        offlineBtn.textContent = UI_COPY.privacy.coreDownloadingBtn(s.completed, s.total || '...');
      } else if (s.ready) {
        offlineBtn.disabled = false;
        offlineBtn.textContent = UI_COPY.header.offlineReady;
      } else {
        offlineBtn.disabled = false;
        const sizeHint = s.totalBytes > 0 ? `（約 ${formatFileSize(s.totalBytes)}）` : '';
        offlineBtn.textContent = s.updateAvailable
          ? `${UI_COPY.header.offlineUpdate}${sizeHint}`
          : `${UI_COPY.header.offlinePrepare}${sizeHint}`;
      }
    }

    if (s.caching) {
      offlineMeta.textContent =
        s.totalBytes > 0
          ? `已下載 ${formatFileSize(s.cachedBytes)} / ${formatFileSize(s.totalBytes)}`
          : UI_COPY.privacy.metaFetchingManifest;
    } else if (s.ready) {
      offlineMeta.textContent = s.ocrReady
        ? UI_COPY.privacy.metaReadyBoth
        : UI_COPY.privacy.metaReadyCore;
    } else if (s.updateAvailable) {
      offlineMeta.textContent = UI_COPY.privacy.metaUpdateAvailable;
    } else {
      const sizeHint = s.totalBytes > 0 ? `（約 ${formatFileSize(s.totalBytes)}）` : '';
      offlineMeta.textContent = s.error
        ? UI_COPY.privacy.metaError(s.error)
        : UI_COPY.privacy.metaNotCached(sizeHint);
    }
  });

  offlineCard.append(offTitle, offSteps, offlineActionRow);

  // 折疊進階驗證：F12 網路紀錄與 CSP 標頭
  const details = document.createElement('details');
  details.className = 'verify-details';
  details.setAttribute('data-testid', 'advanced-verify-details');

  const summaryEl = document.createElement('summary');
  summaryEl.className = 'verify-details__summary';
  summaryEl.textContent = UI_COPY.privacy.advancedSummary;

  const detailsBody = document.createElement('div');
  detailsBody.className = 'verify-details__body';

  const netHeading = document.createElement('h3');
  netHeading.className = 'verify-details__heading';
  netHeading.textContent = UI_COPY.privacy.networkHeading;

  const netSteps = document.createElement('ol');
  netSteps.className = 'verify-steps';
  UI_COPY.privacy.networkSteps.forEach((step) => {
    const li = document.createElement('li');
    li.textContent = step;
    netSteps.append(li);
  });

  const cspHeading = document.createElement('h3');
  cspHeading.className = 'verify-details__heading';
  cspHeading.textContent = UI_COPY.privacy.cspHeading;

  const cspIntro = document.createElement('p');
  cspIntro.className = 'verify-section__text';
  cspIntro.textContent = UI_COPY.privacy.cspIntro;

  const cspPre = document.createElement('pre');
  cspPre.className = 'code-block';
  cspPre.textContent =
    "Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  detailsBody.append(netHeading, netSteps, cspHeading, cspIntro, cspPre);
  details.append(summaryEl, detailsBody);

  // 與上方「進階驗證」完全一致的滿版圓角折疊卡片（<details>）
  const storageDetails = document.createElement('details');
  storageDetails.className = 'verify-details';
  storageDetails.setAttribute('data-testid', 'storage-info-details');

  const storageSummary = document.createElement('summary');
  storageSummary.className = 'verify-details__summary';
  storageSummary.setAttribute('data-testid', 'storage-info-summary');
  storageSummary.textContent = UI_COPY.privacy.storageSummary;

  const storageBody = document.createElement('div');
  storageBody.className = 'verify-details__body';

  const infoList = document.createElement('ul');
  infoList.className = 'info-dialog__list';

  for (const item of UI_COPY.privacy.storageItems) {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = `${item.label}：`;
    li.append(strong, document.createTextNode(item.text));
    infoList.append(li);
  }

  storageBody.append(infoList);
  storageDetails.append(storageSummary, storageBody);
  page.append(header, offlineCard, details, storageDetails);

  return {
    element: page,
    cleanup: () => {
      unsubscribe();
      offlineCtrl.destroy();
      offlineOcrCtrl.destroy();
    },
  };
}
