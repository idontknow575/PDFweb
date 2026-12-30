import './styles/main.css';
import { createIcon } from './components/icons';
import { createOfflineEasterEggButton } from './components/offline-button-easter-egg';
import { UI_COPY } from './content/ui-copy';
import {
  initOfflineSupport,
  startOfflinePrecache,
  subscribeOfflineState,
} from './lib/offline';
import { formatFileSize } from './lib/pdf-validation';
import { renderHomePage } from './pages/home';

type RouteId =
  | 'home'
  | 'merge'
  | 'split'
  | 'organize'
  | 'rotate'
  | 'crop'
  | 'page-numbers'
  | 'watermark'
  | 'images-to-pdf'
  | 'pdf-to-jpg'
  | 'sign'
  | 'fill-form'
  | 'scan'
  | 'protect'
  | 'unlock'
  | 'repair'
  | 'compress'
  | 'to-markdown'
  | 'compare'
  | 'edit'
  | 'redact'
  | 'ocr'
  | 'id-copy'
  | 'packet'
  | 'nup'
  | 'privacy';

interface PageView {
  element: HTMLElement;
  cleanup?: () => void;
}

const ROUTE_TITLES: Record<RouteId, string> = {
  home: UI_COPY.brand.homePageTitle,
  merge: UI_COPY.brand.routeTitle(UI_COPY.tools.merge.title),
  split: UI_COPY.brand.routeTitle(UI_COPY.tools.split.title),
  organize: UI_COPY.brand.routeTitle(UI_COPY.tools.organize.title),
  rotate: UI_COPY.brand.routeTitle(UI_COPY.tools.rotate.title),
  crop: UI_COPY.brand.routeTitle(UI_COPY.tools.crop.title),
  'page-numbers': UI_COPY.brand.routeTitle(UI_COPY.tools.pageNumbers.title),
  watermark: UI_COPY.brand.routeTitle(UI_COPY.tools.watermark.title),
  'images-to-pdf': UI_COPY.brand.routeTitle(UI_COPY.tools.imagesToPdf.title),
  'pdf-to-jpg': UI_COPY.brand.routeTitle(UI_COPY.tools.pdfToJpg.title),
  sign: UI_COPY.brand.routeTitle(UI_COPY.tools.sign.title),
  'fill-form': UI_COPY.brand.routeTitle(UI_COPY.tools.fillForm.title),
  scan: UI_COPY.brand.routeTitle(UI_COPY.tools.scan.title),
  protect: UI_COPY.brand.routeTitle(UI_COPY.tools.protect.title),
  unlock: UI_COPY.brand.routeTitle(UI_COPY.tools.unlock.title),
  repair: UI_COPY.brand.routeTitle(UI_COPY.tools.repair.title),
  compress: UI_COPY.brand.routeTitle(UI_COPY.tools.compress.title),
  'to-markdown': UI_COPY.brand.routeTitle(UI_COPY.tools.toMarkdown.title),
  compare: UI_COPY.brand.routeTitle(UI_COPY.tools.compare.title),
  edit: UI_COPY.brand.routeTitle(UI_COPY.tools.edit.title),
  redact: UI_COPY.brand.routeTitle(UI_COPY.tools.redact.title),
  ocr: UI_COPY.brand.routeTitle(UI_COPY.tools.ocr.title),
  'id-copy': UI_COPY.brand.routeTitle(UI_COPY.tools.idCopy.title),
  packet: UI_COPY.brand.routeTitle(UI_COPY.tools.packet.title),
  nup: UI_COPY.brand.routeTitle(UI_COPY.tools.nup.title),
  privacy: UI_COPY.brand.routeTitle(UI_COPY.privacy.title),
};

function getCurrentRoute(): RouteId {
  const hash = window.location.hash || '#/';
  if (hash.startsWith('#/merge')) return 'merge';
  if (hash.startsWith('#/split')) return 'split';
  if (hash.startsWith('#/organize')) return 'organize';
  if (hash.startsWith('#/rotate')) return 'rotate';
  if (hash.startsWith('#/crop')) return 'crop';
  if (hash.startsWith('#/page-numbers')) return 'page-numbers';
  if (hash.startsWith('#/watermark')) return 'watermark';
  if (hash.startsWith('#/images-to-pdf')) return 'images-to-pdf';
  if (hash.startsWith('#/pdf-to-jpg')) return 'pdf-to-jpg';
  if (hash.startsWith('#/sign')) return 'sign';
  if (hash.startsWith('#/fill-form')) return 'fill-form';
  if (hash.startsWith('#/scan')) return 'scan';
  if (hash.startsWith('#/protect')) return 'protect';
  if (hash.startsWith('#/unlock')) return 'unlock';
  if (hash.startsWith('#/repair')) return 'repair';
  if (hash.startsWith('#/compress')) return 'compress';
  if (hash.startsWith('#/to-markdown')) return 'to-markdown';
  if (hash.startsWith('#/compare')) return 'compare';
  if (hash.startsWith('#/edit')) return 'edit';
  if (hash.startsWith('#/redact')) return 'redact';
  if (hash.startsWith('#/ocr')) return 'ocr';
  if (hash.startsWith('#/id-copy')) return 'id-copy';
  if (hash.startsWith('#/packet')) return 'packet';
  if (hash.startsWith('#/nup')) return 'nup';
  if (hash.startsWith('#/privacy')) return 'privacy';
  return 'home';
}

/**
 * 各工具頁採動態 import() 按需載入，不拖慢首頁啟動
 */
async function loadRouteView(route: RouteId): Promise<PageView> {
  switch (route) {
    case 'merge': {
      const mod = await import('./pages/merge');
      return mod.renderMergePage();
    }
    case 'split': {
      const mod = await import('./pages/split');
      return mod.renderSplitPage();
    }
    case 'organize': {
      const mod = await import('./pages/organize');
      return mod.renderOrganizePage();
    }
    case 'rotate': {
      const mod = await import('./pages/rotate');
      return mod.renderRotatePage();
    }
    case 'crop': {
      const mod = await import('./pages/crop');
      return mod.renderCropPage();
    }
    case 'page-numbers': {
      const mod = await import('./pages/page-numbers');
      return mod.renderPageNumbersPage();
    }
    case 'watermark': {
      const mod = await import('./pages/watermark');
      return mod.renderWatermarkPage();
    }
    case 'images-to-pdf': {
      const mod = await import('./pages/images-to-pdf');
      return mod.renderImagesToPdfPage();
    }
    case 'pdf-to-jpg': {
      const mod = await import('./pages/pdf-to-jpg');
      return mod.renderPdfToJpgPage();
    }
    case 'sign': {
      const mod = await import('./pages/sign');
      return mod.renderSignPage();
    }
    case 'fill-form': {
      const mod = await import('./pages/fill-form');
      return mod.renderFillFormPage();
    }
    case 'scan': {
      const mod = await import('./pages/scan');
      return mod.renderScanPage();
    }
    case 'protect': {
      const mod = await import('./pages/protect');
      return mod.renderProtectPage();
    }
    case 'unlock': {
      const mod = await import('./pages/unlock');
      return mod.renderUnlockPage();
    }
    case 'repair': {
      const mod = await import('./pages/repair');
      return mod.renderRepairPage();
    }
    case 'compress': {
      const mod = await import('./pages/compress');
      return mod.renderCompressPage();
    }
    case 'to-markdown': {
      const mod = await import('./pages/to-markdown');
      return mod.renderToMarkdownPage();
    }
    case 'compare': {
      const mod = await import('./pages/compare');
      return mod.renderComparePage();
    }
    case 'edit': {
      const mod = await import('./pages/edit');
      return mod.renderEditPage();
    }
    case 'redact': {
      const mod = await import('./pages/redact');
      return mod.renderRedactPage();
    }
    case 'ocr': {
      const mod = await import('./pages/ocr');
      return mod.renderOcrPage();
    }
    case 'id-copy': {
      const mod = await import('./pages/id-copy');
      return mod.renderIdCopyPage();
    }
    case 'packet': {
      const mod = await import('./pages/packet');
      return mod.renderPacketPage();
    }
    case 'nup': {
      const mod = await import('./pages/nup');
      return mod.renderNupPage();
    }
    case 'privacy': {
      const mod = await import('./pages/privacy');
      return mod.renderPrivacyPage();
    }
    default:
      return renderHomePage();
  }
}

function bootstrap(): void {
  const app = document.getElementById('app');
  if (!app) return;

  const shell = document.createElement('div');
  shell.className = 'app-shell';

  const header = document.createElement('header');
  header.className = 'topbar';

  const headerInner = document.createElement('div');
  headerInner.className = 'topbar__inner';

  const brand = document.createElement('a');
  brand.href = '#/';
  brand.className = 'brand';
  brand.append(createIcon('logo', 'brand__logo'));

  const brandText = document.createElement('span');
  brandText.className = 'brand__name';
  brandText.textContent = UI_COPY.brand.name;

  const brandTag = document.createElement('span');
  brandTag.className = 'brand__tag';
  brandTag.textContent = UI_COPY.brand.tagline;

  brand.append(brandText, brandTag);

  const nav = document.createElement('nav');
  nav.className = 'topbar__nav';
  nav.setAttribute('aria-label', UI_COPY.header.navAriaLabel);

  const homeLink = document.createElement('a');
  homeLink.href = '#/';
  homeLink.className = 'nav-link';
  homeLink.textContent = UI_COPY.header.navAllTools;

  const privacyLink = document.createElement('a');
  privacyLink.href = '#/privacy';
  privacyLink.className = 'nav-link';
  privacyLink.textContent = UI_COPY.header.navPrivacy;

  nav.append(homeLink, privacyLink);

  const offlineControl = document.createElement('div');
  offlineControl.className = 'offline-control';

  const offlineBtnRow = document.createElement('div');
  offlineBtnRow.className = 'offline-btn-row';

  const offlineCtrl = createOfflineEasterEggButton({
    scope: 'core',
    className: 'offline-btn',
    testId: 'offline-btn',
  });
  const offlineBtn = offlineCtrl.button;

  const offlineOcrCtrl = createOfflineEasterEggButton({
    scope: 'ocr',
    className: 'offline-btn offline-ocr-btn',
    testId: 'offline-ocr-btn',
  });
  const offlineOcrBtn = offlineOcrCtrl.button;
  offlineOcrCtrl.slot.hidden = true;

  offlineBtnRow.append(offlineCtrl.slot, offlineOcrCtrl.slot);

  const offlineHint = document.createElement('span');
  offlineHint.className = 'offline-control__hint';
  offlineHint.setAttribute('data-testid', 'topbar-offline-hint');
  offlineHint.textContent = UI_COPY.header.offlineHint;

  offlineControl.append(offlineBtnRow, offlineHint);
  headerInner.append(brand, nav, offlineControl);
  header.append(headerInner);

  // 新版離線元件提示條（建置版本更新、舊快取淘汰時顯示）
  const updateBanner = document.createElement('div');
  updateBanner.className = 'update-notice';
  updateBanner.setAttribute('role', 'status');
  updateBanner.setAttribute('data-testid', 'offline-update-banner');
  updateBanner.hidden = true;

  const updateText = document.createElement('span');
  updateText.textContent = UI_COPY.header.updateBannerText;

  const updateBtn = document.createElement('button');
  updateBtn.type = 'button';
  updateBtn.className = 'btn btn--primary btn--sm';
  updateBtn.setAttribute('data-testid', 'offline-update-btn');
  updateBtn.textContent = UI_COPY.header.updateBannerBtn;
  updateBtn.addEventListener('click', () => {
    void startOfflinePrecache();
  });

  updateBanner.append(updateText, updateBtn);

  const networkNotice = document.createElement('div');
  networkNotice.className = 'network-notice';
  networkNotice.setAttribute('role', 'status');
  networkNotice.textContent = UI_COPY.header.offlineNetworkNotice;
  networkNotice.hidden = navigator.onLine;

  const updateOnlineBanner = () => {
    networkNotice.hidden = navigator.onLine;
  };
  window.addEventListener('online', updateOnlineBanner);
  window.addEventListener('offline', updateOnlineBanner);

  subscribeOfflineState((s) => {
    updateBanner.hidden = !s.updateAvailable || s.caching;

    if (!s.supported) {
      offlineCtrl.reset();
      offlineBtn.disabled = true;
      offlineBtn.textContent = UI_COPY.header.offlineUnsupported;
      offlineOcrCtrl.slot.hidden = true;
      offlineHint.hidden = true;
      return;
    }

    offlineHint.hidden = false;

    // 選用 OCR 離線語言包按鈕（各自獨立彩蛋狀態）
    if (s.ocrBytes > 0) {
      const ocrOwned = offlineOcrCtrl.syncReadyState(s.ocrReady, s.ocrCaching);
      if (!ocrOwned) {
        offlineOcrCtrl.slot.hidden = false;
        offlineOcrBtn.hidden = false;
        offlineOcrBtn.classList.remove('offline-btn--ready', 'offline-btn--busy');
        if (s.ocrCaching) {
          offlineOcrBtn.disabled = true;
          offlineOcrBtn.classList.add('offline-btn--busy');
          const ocrPct = s.ocrTotal > 0 ? Math.round((s.ocrCompleted / s.ocrTotal) * 100) : 0;
          offlineOcrBtn.textContent = UI_COPY.header.ocrDownloading(ocrPct);
        } else if (s.ocrReady) {
          offlineOcrBtn.disabled = false;
          offlineOcrBtn.classList.add('offline-btn--ready');
          offlineOcrBtn.textContent = UI_COPY.header.ocrReady;
          offlineOcrBtn.title = UI_COPY.header.ocrReadyTitle(formatFileSize(s.ocrBytes));
        } else {
          offlineOcrBtn.disabled = false;
          offlineOcrBtn.textContent = UI_COPY.header.ocrAddBtn(formatFileSize(s.ocrBytes));
          offlineOcrBtn.title = UI_COPY.header.ocrAddTitle;
        }
      }
    } else {
      offlineOcrCtrl.slot.hidden = true;
    }

    // 基礎離線按鈕（若處於已確認／爆炸／已炸毀狀態則維持現狀，不覆寫）
    const coreOwned = offlineCtrl.syncReadyState(s.ready, s.caching);
    if (coreOwned) return;

    offlineCtrl.slot.hidden = false;
    offlineBtn.hidden = false;
    offlineBtn.replaceChildren();
    offlineBtn.classList.remove(
      'offline-btn--ready',
      'offline-btn--busy',
      'offline-btn--error',
      'offline-btn--update',
    );

    if (s.caching) {
      offlineBtn.disabled = true;
      offlineBtn.classList.add('offline-btn--busy');
      const pct = s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0;
      offlineBtn.textContent = UI_COPY.header.offlinePreparing(pct);
      return;
    }

    if (s.ready) {
      offlineBtn.disabled = false;
      offlineBtn.classList.add('offline-btn--ready');
      offlineBtn.append(createIcon('check', 'icon icon--xs'));
      const label = document.createElement('span');
      label.textContent = UI_COPY.header.offlineReady;
      offlineBtn.append(label);
      offlineBtn.title = UI_COPY.header.offlineReadyTitle(
        s.totalBytes > 0 ? formatFileSize(s.totalBytes) : undefined,
      );
      return;
    }

    offlineBtn.disabled = false;
    const sizeNote = s.totalBytes > 0 ? `（約 ${formatFileSize(s.totalBytes)}）` : '';

    if (s.updateAvailable) {
      offlineBtn.classList.add('offline-btn--update');
      offlineBtn.append(createIcon('offline', 'icon icon--xs'));
      const label = document.createElement('span');
      label.textContent = `${UI_COPY.header.offlineUpdate}${sizeNote}`;
      offlineBtn.append(label);
      return;
    }

    if (s.error) {
      offlineBtn.classList.add('offline-btn--error');
      offlineBtn.title = s.error;
    }
    offlineBtn.append(createIcon('offline', 'icon icon--xs'));
    const label = document.createElement('span');
    label.textContent = s.error
      ? UI_COPY.header.offlineRetry
      : `${UI_COPY.header.offlinePrepare}${sizeNote}`;
    offlineBtn.append(label);
  });

  const main = document.createElement('main');
  main.className = 'main-content';

  const footer = document.createElement('footer');
  footer.className = 'footer';

  const footerInner = document.createElement('div');
  footerInner.className = 'footer__inner';

  const footerCopy = document.createElement('p');
  footerCopy.textContent = UI_COPY.brand.footerCopy;

  const footerLinks = document.createElement('div');
  footerLinks.className = 'footer__links';

  const footerPrivacy = document.createElement('a');
  footerPrivacy.href = '#/privacy';
  footerPrivacy.textContent = UI_COPY.brand.footerPrivacyLink;

  footerLinks.append(footerPrivacy);
  footerInner.append(footerCopy, footerLinks);
  footer.append(footerInner);

  shell.append(header, updateBanner, networkNotice, main, footer);
  app.replaceChildren(shell);

  let activeCleanup: (() => void) | undefined;
  let routeVersion = 0;

  async function renderRoute(): Promise<void> {
    const token = ++routeVersion;
    activeCleanup?.();
    activeCleanup = undefined;

    const route = getCurrentRoute();
    homeLink.classList.toggle('nav-link--active', route === 'home');
    privacyLink.classList.toggle('nav-link--active', route === 'privacy');

    document.title = ROUTE_TITLES[route];

    if (route !== 'home') {
      const loading = document.createElement('p');
      loading.className = 'route-loading';
      loading.textContent = UI_COPY.header.routeLoading;
      main.replaceChildren(loading);
    }

    try {
      const view = await loadRouteView(route);
      if (token !== routeVersion) {
        view.cleanup?.();
        return;
      }
      main.replaceChildren(view.element);
      activeCleanup = view.cleanup;
      window.scrollTo({ top: 0 });
    } catch {
      if (token !== routeVersion) return;
      const errBox = document.createElement('div');
      errBox.className = 'alert alert--error';
      errBox.textContent = UI_COPY.header.routeLoadError;
      main.replaceChildren(errBox);
    }
  }

  window.addEventListener('hashchange', () => {
    void renderRoute();
  });
  void renderRoute();
  void initOfflineSupport();
}

bootstrap();
