import { createDownloadPanel } from '../components/download-panel';
import { createIcon } from '../components/icons';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { detectSupportedImageMime, processScanCapture } from '../lib/image-processing';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import type { ImagePageSize } from '../lib/stage2-ops';
import { runImagesToPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type ScanFilterMode = 'original' | 'bw';

interface ScannedShot {
  id: string;
  label: string;
  mode: ScanFilterMode;
  bytes: Uint8Array;
  width: number;
  height: number;
  previewBlobUrl: string;
}

export function renderScanPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.scan;
  const shell = createToolShell({
    icon: 'camera',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let stream: MediaStream | null = null;
  let shots: ScannedShot[] = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let filterMode: ScanFilterMode = 'bw';
  let pageSize: Extract<ImagePageSize, 'a4' | 'fit'> = 'a4';
  let isBusy = false;
  let disposed = false;
  let shotSeq = 1;

  const panel = document.createElement('section');
  panel.className = 'tool-panel';

  // 隱藏的本機／相簿選圖降級輸入
  const fallbackInput = document.createElement('input');
  fallbackInput.type = 'file';
  fallbackInput.accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
  fallbackInput.multiple = true;
  fallbackInput.className = 'sr-only';
  fallbackInput.setAttribute('data-testid', 'scan-fallback-input');
  fallbackInput.addEventListener('change', () => {
    const files = Array.from(fallbackInput.files ?? []);
    fallbackInput.value = '';
    if (files.length > 0) void handleFallbackFiles(files);
  });

  // 上方控制列：影像模式（原圖／黑白）與相機／選圖按鈕
  const topControls = document.createElement('div');
  topControls.className = 'merge-toolbar';

  const modeGroup = document.createElement('div');
  modeGroup.className = 'segmented-group';
  modeGroup.setAttribute('role', 'radiogroup');
  modeGroup.setAttribute('aria-label', '影像模式');

  const origBtn = document.createElement('button');
  origBtn.type = 'button';
  origBtn.className = 'segmented-btn';
  origBtn.setAttribute('data-testid', 'scan-mode-original');
  origBtn.textContent = copy.modeOriginal;

  const bwBtn = document.createElement('button');
  bwBtn.type = 'button';
  bwBtn.className = 'segmented-btn segmented-btn--active';
  bwBtn.setAttribute('data-testid', 'scan-mode-bw');
  bwBtn.textContent = copy.modeBw;

  function setFilterMode(next: ScanFilterMode): void {
    filterMode = next;
    origBtn.classList.toggle('segmented-btn--active', filterMode === 'original');
    bwBtn.classList.toggle('segmented-btn--active', filterMode === 'bw');
  }
  origBtn.addEventListener('click', () => setFilterMode('original'));
  bwBtn.addEventListener('click', () => setFilterMode('bw'));
  modeGroup.append(origBtn, bwBtn);

  const camBtns = document.createElement('div');
  camBtns.className = 'merge-toolbar__actions';

  const startCamBtn = document.createElement('button');
  startCamBtn.type = 'button';
  startCamBtn.className = 'btn btn--primary btn--sm';
  startCamBtn.setAttribute('data-testid', 'scan-start-camera');
  startCamBtn.append(createIcon('camera', 'icon icon--xs'));
  startCamBtn.append(document.createTextNode(copy.startCamBtn));
  startCamBtn.addEventListener('click', () => {
    void startCamera();
  });

  const stopCamBtn = document.createElement('button');
  stopCamBtn.type = 'button';
  stopCamBtn.className = 'btn btn--ghost btn--sm';
  stopCamBtn.setAttribute('data-testid', 'scan-stop-camera');
  stopCamBtn.textContent = copy.stopCamBtn;
  stopCamBtn.hidden = true;
  stopCamBtn.addEventListener('click', () => {
    stopCamera();
  });

  const pickPhotoBtn = document.createElement('button');
  pickPhotoBtn.type = 'button';
  pickPhotoBtn.className = 'btn btn--secondary btn--sm';
  pickPhotoBtn.setAttribute('data-testid', 'scan-pick-photo');
  pickPhotoBtn.textContent = copy.pickPhotoBtn;
  pickPhotoBtn.addEventListener('click', () => {
    if (!isBusy) fallbackInput.click();
  });

  camBtns.append(startCamBtn, stopCamBtn, pickPhotoBtn);
  topControls.append(modeGroup, camBtns);

  // 相機取景框
  const cameraBox = document.createElement('div');
  cameraBox.className = 'scan-camera-box';
  cameraBox.hidden = true;

  const videoEl = document.createElement('video');
  videoEl.className = 'scan-video';
  videoEl.autoplay = true;
  videoEl.playsInline = true;
  videoEl.muted = true;

  const captureRow = document.createElement('div');
  captureRow.className = 'scan-capture-row';

  const snapBtn = document.createElement('button');
  snapBtn.type = 'button';
  snapBtn.className = 'btn btn--primary btn--lg';
  snapBtn.setAttribute('data-testid', 'scan-snap-btn');
  snapBtn.textContent = copy.snapBtn;
  snapBtn.addEventListener('click', () => {
    void captureFromCamera();
  });

  const scanHint = document.createElement('p');
  scanHint.className = 'field-group__hint';
  scanHint.textContent = copy.scanHint;

  captureRow.append(snapBtn, scanHint);
  cameraBox.append(videoEl, captureRow);

  // 已拍攝／已選取頁面清單
  const shotsSection = document.createElement('div');
  shotsSection.className = 'scan-shots-section';
  shotsSection.hidden = true;

  const shotsHeader = document.createElement('div');
  shotsHeader.className = 'merge-toolbar';
  const shotsSummary = document.createElement('p');
  shotsSummary.className = 'merge-toolbar__summary';
  shotsSummary.setAttribute('data-testid', 'scan-summary');

  const clearShotsBtn = document.createElement('button');
  clearShotsBtn.type = 'button';
  clearShotsBtn.className = 'btn btn--ghost btn--sm';
  clearShotsBtn.textContent = copy.clearShotsBtn;
  clearShotsBtn.addEventListener('click', () => {
    if (isBusy) return;
    releaseShots();
    shots = [];
    renderShots();
  });
  shotsHeader.append(shotsSummary, clearShotsBtn);

  const shotsGrid = document.createElement('div');
  shotsGrid.className = 'thumb-grid';
  shotsGrid.setAttribute('data-testid', 'scan-shots-grid');

  // 紙張大小與匯出按鈕
  const exportBar = document.createElement('div');
  exportBar.className = 'scan-export-bar';

  const sizeGroup = document.createElement('div');
  sizeGroup.className = 'field-group';
  const sizeLabel = document.createElement('label');
  sizeLabel.className = 'field-group__label';
  sizeLabel.htmlFor = 'scan-page-size';
  sizeLabel.textContent = copy.pageSizeLabel;
  const sizeSelect = document.createElement('select');
  sizeSelect.id = 'scan-page-size';
  sizeSelect.className = 'text-input';
  sizeSelect.setAttribute('data-testid', 'scan-page-size');
  [
    { v: 'a4', t: 'A4（自動對應直向／橫向，留小邊距）' },
    { v: 'fit', t: '符合照片原尺寸（無白邊）' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    sizeSelect.append(opt);
  });
  sizeSelect.addEventListener('change', () => {
    pageSize = sizeSelect.value as 'a4' | 'fit';
  });
  sizeGroup.append(sizeLabel, sizeSelect);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'scan-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleExportPdf();
  });

  exportBar.append(sizeGroup, runBtn);
  shotsSection.append(shotsHeader, shotsGrid, exportBar);

  panel.append(fallbackInput, topControls, cameraBox, shotsSection);
  shell.workspace.append(panel);

  function stopCamera(): void {
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // 忽略已停止的軌道
        }
      }
      stream = null;
    }
    videoEl.srcObject = null;
    cameraBox.hidden = true;
    startCamBtn.hidden = false;
    stopCamBtn.hidden = true;
  }

  function releaseShots(): void {
    for (const s of shots) URL.revokeObjectURL(s.previewBlobUrl);
  }

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function moveShot(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= shots.length) return;
    const copy = [...shots];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    shots = copy;
    renderShots();
  }

  function removeShot(id: string): void {
    const target = shots.find((s) => s.id === id);
    if (target) URL.revokeObjectURL(target.previewBlobUrl);
    shots = shots.filter((s) => s.id !== id);
    renderShots();
  }

  function renderShots(): void {
    shotsSection.hidden = shots.length === 0;
    runBtn.disabled = isBusy || shots.length === 0;
    shotsSummary.textContent = `已收集 ${shots.length} 頁掃描畫面`;
    if (shell.result.hidden) {
      shell.setActiveStep(shots.length > 0 ? 1 : 0);
    }

    shotsGrid.replaceChildren();
    shots.forEach((shot, idx) => {
      const card = document.createElement('article');
      card.className = 'thumb-card';
      card.setAttribute('data-testid', `scan-shot-${idx}`);

      const stage = document.createElement('div');
      stage.className = 'thumb-card__stage';
      const img = document.createElement('img');
      img.src = shot.previewBlobUrl;
      img.alt = `第 ${idx + 1} 頁掃描預覽`;
      img.className = 'thumb-card__img';
      const badge = document.createElement('span');
      badge.className =
        shot.mode === 'bw'
          ? 'thumb-card__badge thumb-card__badge--accent'
          : 'thumb-card__badge';
      badge.textContent = shot.mode === 'bw' ? '黑白' : '原圖';
      stage.append(img, badge);

      const cap = document.createElement('div');
      cap.className = 'thumb-card__caption';
      cap.textContent = `第 ${idx + 1} 頁 · ${shot.label}`;

      const actions = document.createElement('div');
      actions.className = 'thumb-card__actions';
      const row = document.createElement('div');
      row.className = 'thumb-card__btn-row';

      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.className = 'icon-btn icon-btn--xs';
      leftBtn.title = '前移';
      leftBtn.disabled = isBusy || idx === 0;
      leftBtn.append(createIcon('left', 'icon icon--xs'));
      leftBtn.addEventListener('click', () => moveShot(idx, -1));

      const rightBtn = document.createElement('button');
      rightBtn.type = 'button';
      rightBtn.className = 'icon-btn icon-btn--xs';
      rightBtn.title = '後移';
      rightBtn.disabled = isBusy || idx === shots.length - 1;
      rightBtn.append(createIcon('right', 'icon icon--xs'));
      rightBtn.addEventListener('click', () => moveShot(idx, 1));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn icon-btn--xs icon-btn--danger';
      delBtn.title = '刪除';
      delBtn.disabled = isBusy;
      delBtn.append(createIcon('trash', 'icon icon--xs'));
      delBtn.addEventListener('click', () => removeShot(shot.id));

      row.append(leftBtn, rightBtn, delBtn);
      actions.append(row);
      card.append(stage, cap, actions);
      shotsGrid.append(card);
    });
  }

  async function startCamera(): Promise<void> {
    shell.clearAlerts();

    if (!window.isSecureContext) {
      shell.pushAlert({
        variant: 'warning',
        title: '非安全連線環境無法開啟相機',
        message: '瀏覽器限制僅在 HTTPS 或本機（127.0.0.1 / localhost）環境才允許存取相機。',
        suggestion: '請直接點選「從相簿／本機選取照片」來製作掃描 PDF。',
      });
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      shell.pushAlert({
        variant: 'warning',
        title: '此裝置或瀏覽器不支援相機存取',
        message: '目前瀏覽器未提供相機媒體介面（getUserMedia）。',
        suggestion: '請改用「從相簿／本機選取照片」選取已拍攝的文件照片。',
      });
      return;
    }

    try {
      stopCamera();
      const acquired = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      if (disposed) {
        for (const track of acquired.getTracks()) {
          track.stop();
        }
        return;
      }
      stream = acquired;
      videoEl.srcObject = stream;
      await videoEl.play();
      if (disposed) {
        stopCamera();
        return;
      }
      cameraBox.hidden = false;
      startCamBtn.hidden = true;
      stopCamBtn.hidden = false;
    } catch (err) {
      stopCamera();
      if (disposed) return;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        shell.pushAlert({
          variant: 'warning',
          title: '相機權限已被拒絕',
          message: '您拒絕了瀏覽器存取相機的權限，因此無法即時拍照。',
          suggestion: '可在網址列重新允許相機權限，或直接點選「從相簿／本機選取照片」。',
        });
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        shell.pushAlert({
          variant: 'warning',
          title: '找不到可用的相機鏡頭',
          message: '系統未偵測到連接的相機裝置。',
          suggestion: '請改點「從相簿／本機選取照片」匯入您用手機拍好的文件照片。',
        });
      } else {
        shell.pushAlert({
          variant: 'warning',
          title: '無法開啟相機',
          message: '相機可能正被其他應用程式佔用或裝置暫時無法存取。',
          suggestion: '請關閉其他視訊軟體後重試，或改用「從相簿／本機選取照片」。',
        });
      }
    }
  }

  async function captureFromCamera(): Promise<void> {
    if (!stream || isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    try {
      const processed = await processScanCapture(videoEl, filterMode);
      shots.push({
        id: `shot-${shotSeq}`,
        label: `拍攝 #${shotSeq}`,
        mode: filterMode,
        bytes: processed.bytes,
        width: processed.width,
        height: processed.height,
        previewBlobUrl: processed.previewBlobUrl,
      });
      shotSeq += 1;
      renderShots();
    } catch (err) {
      const appErr = classifyPdfError(err);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      renderShots();
    }
  }

  async function handleFallbackFiles(files: File[]): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.progress.setVisible(true);

    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        shell.progress.setProgress(
          Math.round(((i + 0.5) / files.length) * 100),
          `正在套用${filterMode === 'bw' ? '黑白' : '原圖'}效果：「${file.name}」(${i + 1}/${files.length})...`,
        );

        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const mime = detectSupportedImageMime(rawBytes);
        if (!mime) {
          shell.pushAlert({
            variant: 'error',
            title: '不支援的照片格式',
            message: `「${file.name}」不是有效的 JPG、PNG 或 WebP 圖片。`,
            suggestion: '請選擇 JPG、PNG 或 WebP 格式的照片檔案。',
          });
          continue;
        }

        const processed = await processScanCapture(new Blob([rawBytes], { type: mime }), filterMode);
        shots.push({
          id: `shot-${shotSeq++}`,
          label: file.name,
          mode: filterMode,
          bytes: processed.bytes,
          width: processed.width,
          height: processed.height,
          previewBlobUrl: processed.previewBlobUrl,
        });
      }
      renderShots();
    } catch (err) {
      const appErr = classifyPdfError(err);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      shell.progress.setVisible(false);
      renderShots();
    }
  }

  async function handleExportPdf(): Promise<void> {
    if (isBusy || shots.length === 0) return;
    isBusy = true;
    shell.clearAlerts();
    stopCamera();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(10, '正在背景將掃描頁面組裝為 PDF...');
    renderShots();

    try {
      const res = await runImagesToPdfInWorker(
        shots.map((s) => ({ name: s.label, bytes: s.bytes, mimeType: 'image/jpeg' })),
        {
          pageSize,
          orientation: 'auto',
          margin: pageSize === 'a4' ? 'small' : 'none',
        },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );
      if (disposed) return;

      releaseResultPreviews();
      try {
        const previews = await renderPreviewStrip(res.bytes, 6, 128);
        if (disposed) {
          for (const p of previews) URL.revokeObjectURL(p.blobUrl);
          return;
        }
        resultPreviews = previews;
      } catch {
        resultPreviews = [];
      }
      if (disposed) return;

      const defaultName = sanitizeOutputFilename('掃描文件.pdf');
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已將 ${res.pageCount} 頁掃描畫面匯出為 PDF（${formatFileSize(res.bytes.byteLength)}）。`,
        previews: resultPreviews,
        onReset: () => {
          releaseResultPreviews();
          shell.result.replaceChildren();
          shell.result.hidden = true;
          shell.workspace.hidden = false;
          shell.setActiveStep(1);
        },
      });

      shell.result.replaceChildren(downloadPanel);
      shell.workspace.hidden = true;
      shell.result.hidden = false;
      shell.setActiveStep(3);
    } catch (err) {
      if (disposed) return;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
      shell.setActiveStep(1);
    } finally {
      isBusy = false;
      if (!disposed) {
        shell.progress.setVisible(false);
        renderShots();
      }
    }
  }

  const handlePageHide = () => stopCamera();
  window.addEventListener('pagehide', handlePageHide);

  return {
    element: shell.page,
    cleanup: () => {
      disposed = true;
      window.removeEventListener('pagehide', handlePageHide);
      stopCamera();
      releaseShots();
      shots = [];
      releaseResultPreviews();
    },
  };
}
