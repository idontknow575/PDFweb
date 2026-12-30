import { createAlertBanner } from '../components/alert-banner';
import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import {
  openPdfThumbnailSession,
  type PdfThumbnailSession,
} from '../components/page-thumbnail-grid';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { formatCalendarDate, type DateCalendarMode } from '../lib/date-format';
import {
  detectSupportedImageMime,
  removeWhiteBackgroundToPng,
  type SupportedImageMime,
} from '../lib/image-processing';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import type { SignatureImageAsset, SignaturePlacement } from '../lib/stage2-ops';
import { runSignPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

interface SignatureAssetState {
  id: string;
  label: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  blobUrl: string;
  imgEl: HTMLImageElement;
}

interface PlacedSignatureState {
  uid: string;
  assetId: string;
  pageNumber: number; // 1-based, or 0 for all pages
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
}

type DrawColor = '#14191f' | '#164b9a' | '#b93125';

function cropTransparentCanvas(src: HTMLCanvasElement): HTMLCanvasElement | null {
  const ctx = src.getContext('2d');
  if (!ctx) return null;
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const pad = 8;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const outCtx = out.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

export function renderSignPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.sign;
  const shell = createToolShell({
    icon: 'sign',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  // 依規定於畫面明確標註「這不是數位憑證簽章」
  const certWarning = createAlertBanner({
    variant: 'warning',
    title: copy.disclaimer.title,
    message: copy.disclaimer.message,
    suggestion: copy.disclaimer.suggestion,
  });
  certWarning.setAttribute('data-testid', 'sign-disclaimer');
  shell.workspace.append(certWarning);

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let totalPages = 0;
  let currentPage = 1;
  let currentPageImg: HTMLImageElement | null = null;
  let currentPageBlobUrl: string | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;
  let renderSeq = 0;

  // 簽名圖庫與已放置項目
  const assets = new Map<string, SignatureAssetState>();
  let placements: PlacedSignatureState[] = [];
  let selectedPlacementUid: string | null = null;
  let assetSeq = 1;
  let placeSeq = 1;

  // 上傳圖片暫存狀態（供「自動去背」開關即時切換）
  let uploadedRawBytes: Uint8Array | null = null;
  let uploadedRawMime: SupportedImageMime | null = null;
  let uploadedRawName = '';
  let uploadedPreviewUrl: string | null = null;
  let uploadedProcessedBytes: Uint8Array | null = null;
  let uploadedProcessedMime: 'image/png' | 'image/jpeg' | null = null;
  let uploadedProcessedDims = { w: 0, h: 0 };

  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      if (files[0]) void loadPdfFile(files[0]);
    },
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  // 檔案列與分頁控制
  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'sign-summary');

  const pager = document.createElement('div');
  pager.className = 'merge-toolbar__actions';

  const prevPageBtn = document.createElement('button');
  prevPageBtn.type = 'button';
  prevPageBtn.className = 'btn btn--secondary btn--sm';
  prevPageBtn.setAttribute('data-testid', 'sign-prev-page');
  prevPageBtn.textContent = UI_COPY.common.prevPage;
  prevPageBtn.addEventListener('click', () => {
    if (currentPage > 1) void goToPage(currentPage - 1);
  });

  const pageIndicator = document.createElement('span');
  pageIndicator.className = 'meta-chip';
  pageIndicator.setAttribute('data-testid', 'sign-page-indicator');

  const nextPageBtn = document.createElement('button');
  nextPageBtn.type = 'button';
  nextPageBtn.className = 'btn btn--secondary btn--sm';
  nextPageBtn.setAttribute('data-testid', 'sign-next-page');
  nextPageBtn.textContent = UI_COPY.common.nextPage;
  nextPageBtn.addEventListener('click', () => {
    if (currentPage < totalPages) void goToPage(currentPage + 1);
  });

  const changeFileBtn = document.createElement('button');
  changeFileBtn.type = 'button';
  changeFileBtn.className = 'btn btn--ghost btn--sm';
  changeFileBtn.textContent = UI_COPY.common.changeFile;
  changeFileBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  pager.append(prevPageBtn, pageIndicator, nextPageBtn, changeFileBtn);
  toolbar.append(summary, pager);

  // 主編輯區：左側簽名建立／控制，右側互動畫布
  const editor = document.createElement('div');
  editor.className = 'sign-editor';

  const leftCol = document.createElement('div');
  leftCol.className = 'sign-controls';

  const modeTabs = document.createElement('div');
  modeTabs.className = 'segmented-group';
  const drawTabBtn = document.createElement('button');
  drawTabBtn.type = 'button';
  drawTabBtn.className = 'segmented-btn segmented-btn--active';
  drawTabBtn.setAttribute('data-testid', 'sign-tab-draw');
  drawTabBtn.textContent = copy.tabDraw;

  const uploadTabBtn = document.createElement('button');
  uploadTabBtn.type = 'button';
  uploadTabBtn.className = 'segmented-btn';
  uploadTabBtn.setAttribute('data-testid', 'sign-tab-upload');
  uploadTabBtn.textContent = copy.tabUpload;
  modeTabs.append(drawTabBtn, uploadTabBtn);

  // (a) 手寫簽名板
  const drawBox = document.createElement('div');
  drawBox.className = 'sign-pad-box';

  const padCanvas = document.createElement('canvas');
  padCanvas.className = 'sign-pad-canvas';
  padCanvas.width = 420;
  padCanvas.height = 170;
  padCanvas.setAttribute('data-testid', 'sign-pad-canvas');

  let drawColor: DrawColor = '#14191f';
  let strokeWidth = 3;
  let isDrawing = false;
  let hasStrokes = false;

  const padCtx = padCanvas.getContext('2d')!;
  padCtx.lineCap = 'round';
  padCtx.lineJoin = 'round';

  function getPadCoords(e: PointerEvent): { x: number; y: number } {
    const rect = padCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * padCanvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * padCanvas.height,
    };
  }

  padCanvas.addEventListener('pointerdown', (e) => {
    isDrawing = true;
    hasStrokes = true;
    padCanvas.setPointerCapture(e.pointerId);
    const { x, y } = getPadCoords(e);
    padCtx.strokeStyle = drawColor;
    padCtx.lineWidth = strokeWidth;
    padCtx.beginPath();
    padCtx.moveTo(x, y);
    padCtx.lineTo(x + 0.1, y + 0.1);
    padCtx.stroke();
  });

  padCanvas.addEventListener('pointermove', (e) => {
    if (!isDrawing) return;
    const { x, y } = getPadCoords(e);
    padCtx.lineTo(x, y);
    padCtx.stroke();
  });

  const endDraw = () => {
    isDrawing = false;
  };
  padCanvas.addEventListener('pointerup', endDraw);
  padCanvas.addEventListener('pointercancel', endDraw);

  const penToolbar = document.createElement('div');
  penToolbar.className = 'sign-pen-toolbar';

  const colorChoices: Array<{ hex: DrawColor; label: string; cls: string }> = [
    { hex: '#14191f', label: '黑色', cls: 'swatch--black' },
    { hex: '#164b9a', label: '藍色', cls: 'swatch--blue' },
    { hex: '#b93125', label: '紅色', cls: 'swatch--red' },
  ];
  const swatchBtns: HTMLButtonElement[] = [];
  for (const c of colorChoices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn ${c.cls}${c.hex === drawColor ? ' swatch-btn--active' : ''}`;
    btn.title = c.label;
    btn.setAttribute('aria-label', `筆畫顏色：${c.label}`);
    btn.addEventListener('click', () => {
      drawColor = c.hex;
      swatchBtns.forEach((b) => b.classList.remove('swatch-btn--active'));
      btn.classList.add('swatch-btn--active');
    });
    swatchBtns.push(btn);
    penToolbar.append(btn);
  }

  const widthLabel = document.createElement('label');
  widthLabel.className = 'sign-width-label';
  widthLabel.textContent = '粗細';
  const widthInput = document.createElement('input');
  widthInput.type = 'range';
  widthInput.min = '1';
  widthInput.max = '8';
  widthInput.value = String(strokeWidth);
  widthInput.addEventListener('input', () => {
    strokeWidth = Number(widthInput.value);
  });
  widthLabel.append(widthInput);

  const clearPadBtn = document.createElement('button');
  clearPadBtn.type = 'button';
  clearPadBtn.className = 'btn btn--ghost btn--sm';
  clearPadBtn.textContent = '清除';
  clearPadBtn.addEventListener('click', () => {
    padCtx.clearRect(0, 0, padCanvas.width, padCanvas.height);
    hasStrokes = false;
  });

  penToolbar.append(widthLabel, clearPadBtn);

  const placeDrawnRow = document.createElement('div');
  placeDrawnRow.className = 'sign-place-row';

  const placeDrawnCurrentBtn = document.createElement('button');
  placeDrawnCurrentBtn.type = 'button';
  placeDrawnCurrentBtn.className = 'btn btn--secondary btn--sm';
  placeDrawnCurrentBtn.setAttribute('data-testid', 'sign-place-drawn');
  placeDrawnCurrentBtn.textContent = '放置到目前頁';
  placeDrawnCurrentBtn.addEventListener('click', () => {
    void addDrawnSignature(currentPage);
  });

  const placeDrawnAllBtn = document.createElement('button');
  placeDrawnAllBtn.type = 'button';
  placeDrawnAllBtn.className = 'btn btn--ghost btn--sm';
  placeDrawnAllBtn.setAttribute('data-testid', 'sign-place-drawn-all');
  placeDrawnAllBtn.textContent = '套用到全部頁';
  placeDrawnAllBtn.addEventListener('click', () => {
    void addDrawnSignature(0);
  });

  placeDrawnRow.append(placeDrawnCurrentBtn, placeDrawnAllBtn);
  drawBox.append(padCanvas, penToolbar, placeDrawnRow);

  // (b) 上傳圖片簽名 + 自動去背勾選框（預設不勾選）
  const uploadBox = document.createElement('div');
  uploadBox.className = 'sign-upload-box';
  uploadBox.hidden = true;

  const sigImgInput = document.createElement('input');
  sigImgInput.type = 'file';
  sigImgInput.accept = 'image/png,image/jpeg,.png,.jpg,.jpeg';
  sigImgInput.setAttribute('data-testid', 'sign-image-input');

  const removeBgLabel = document.createElement('label');
  removeBgLabel.className = 'checkbox-row';
  const removeBgCheck = document.createElement('input');
  removeBgCheck.type = 'checkbox';
  removeBgCheck.checked = false;
  removeBgCheck.setAttribute('data-testid', 'sign-remove-bg');
  const removeBgText = document.createElement('span');
  removeBgText.textContent = '自動去背（將白底轉為透明）';
  removeBgLabel.append(removeBgCheck, removeBgText);

  const uploadPreviewWrap = document.createElement('div');
  uploadPreviewWrap.className = 'sign-upload-preview';
  uploadPreviewWrap.hidden = true;
  const uploadPreviewImg = document.createElement('img');
  uploadPreviewImg.alt = '簽名圖片預覽';
  uploadPreviewImg.className = 'sign-upload-preview__img';
  uploadPreviewWrap.append(uploadPreviewImg);

  const placeUploadRow = document.createElement('div');
  placeUploadRow.className = 'sign-place-row';

  const placeUploadCurrentBtn = document.createElement('button');
  placeUploadCurrentBtn.type = 'button';
  placeUploadCurrentBtn.className = 'btn btn--secondary btn--sm';
  placeUploadCurrentBtn.setAttribute('data-testid', 'sign-place-upload');
  placeUploadCurrentBtn.disabled = true;
  placeUploadCurrentBtn.textContent = '放置到目前頁';
  placeUploadCurrentBtn.addEventListener('click', () => {
    void addUploadedSignature(currentPage);
  });

  const placeUploadAllBtn = document.createElement('button');
  placeUploadAllBtn.type = 'button';
  placeUploadAllBtn.className = 'btn btn--ghost btn--sm';
  placeUploadAllBtn.setAttribute('data-testid', 'sign-place-upload-all');
  placeUploadAllBtn.disabled = true;
  placeUploadAllBtn.textContent = '套用到全部頁';
  placeUploadAllBtn.addEventListener('click', () => {
    void addUploadedSignature(0);
  });

  placeUploadRow.append(placeUploadCurrentBtn, placeUploadAllBtn);
  uploadBox.append(sigImgInput, removeBgLabel, uploadPreviewWrap, placeUploadRow);

  drawTabBtn.addEventListener('click', () => {
    drawTabBtn.classList.add('segmented-btn--active');
    uploadTabBtn.classList.remove('segmented-btn--active');
    drawBox.hidden = false;
    uploadBox.hidden = true;
  });

  uploadTabBtn.addEventListener('click', () => {
    uploadTabBtn.classList.add('segmented-btn--active');
    drawTabBtn.classList.remove('segmented-btn--active');
    drawBox.hidden = true;
    uploadBox.hidden = false;
  });

  async function refreshUploadedImagePreview(): Promise<void> {
    if (!uploadedRawBytes || !uploadedRawMime) return;
    if (uploadedPreviewUrl) {
      URL.revokeObjectURL(uploadedPreviewUrl);
      uploadedPreviewUrl = null;
    }

    if (removeBgCheck.checked) {
      const processed = await removeWhiteBackgroundToPng(uploadedRawBytes, uploadedRawMime);
      uploadedProcessedBytes = processed.bytes;
      uploadedProcessedMime = 'image/png';
      uploadedProcessedDims = { w: processed.width, h: processed.height };
      uploadedPreviewUrl = processed.previewBlobUrl;
    } else {
      const safeCopy = new Uint8Array(uploadedRawBytes.byteLength);
      safeCopy.set(uploadedRawBytes);
      const blob = new Blob([safeCopy], { type: uploadedRawMime });
      const url = URL.createObjectURL(blob);
      const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth || 200, h: img.naturalHeight || 80 });
        img.onerror = () => reject(new Error('圖片載入失敗'));
        img.src = url;
      });
      uploadedProcessedBytes = uploadedRawBytes;
      uploadedProcessedMime = uploadedRawMime === 'image/png' ? 'image/png' : 'image/jpeg';
      uploadedProcessedDims = dims;
      uploadedPreviewUrl = url;
    }

    uploadPreviewImg.src = uploadedPreviewUrl;
    uploadPreviewWrap.hidden = false;
    placeUploadCurrentBtn.disabled = false;
    placeUploadAllBtn.disabled = false;
  }

  sigImgInput.addEventListener('change', async () => {
    const f = sigImgInput.files?.[0];
    sigImgInput.value = '';
    if (!f) return;
    shell.clearAlerts();
    const bytes = new Uint8Array(await f.arrayBuffer());
    const mime = detectSupportedImageMime(bytes);
    if (!mime || (mime !== 'image/png' && mime !== 'image/jpeg')) {
      shell.pushAlert({
        variant: 'error',
        title: '圖片格式不支援',
        message: `「${f.name}」不是有效的 PNG 或 JPG 圖片。`,
        suggestion: '請選擇 PNG 或 JPG 格式的簽名圖檔。',
      });
      return;
    }
    uploadedRawBytes = bytes;
    uploadedRawMime = mime;
    uploadedRawName = f.name;
    try {
      await refreshUploadedImagePreview();
    } catch (err) {
      const appErr = classifyPdfError(err, f.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    }
  });

  removeBgCheck.addEventListener('change', () => {
    void refreshUploadedImagePreview();
  });

  // 已放置簽名清單
  const placedSection = document.createElement('div');
  placedSection.className = 'sign-placed-section';
  const placedTitle = document.createElement('p');
  placedTitle.className = 'field-group__label';
  placedTitle.textContent = '已放置的簽名（在右側預覽上可拖曳移動、拖拉右下角縮放）';
  const placedList = document.createElement('ul');
  placedList.className = 'sign-placed-list';
  placedList.setAttribute('data-testid', 'sign-placed-list');
  placedSection.append(placedTitle, placedList);

  // 選用：附加簽署日期（民國年／西元年）
  const signDateBox = document.createElement('div');
  signDateBox.className = 'edit-subpanel';

  const signDateCheckLabel = document.createElement('label');
  signDateCheckLabel.className = 'checkbox-row';
  const signDateCheck = document.createElement('input');
  signDateCheck.type = 'checkbox';
  signDateCheck.checked = false;
  signDateCheck.setAttribute('data-testid', 'sign-date-enable');
  const signDateText = document.createElement('span');
  signDateText.textContent = '附加簽署日期';
  signDateCheckLabel.append(signDateCheck, signDateText);

  const signDateSelect = document.createElement('select');
  signDateSelect.className = 'text-input text-input--sm';
  signDateSelect.setAttribute('aria-label', '簽署日期格式');
  signDateSelect.setAttribute('data-testid', 'sign-date-calendar');
  signDateSelect.hidden = true;
  [
    { v: 'roc', t: `民國年（${formatCalendarDate('roc')}）` },
    { v: 'roc-short', t: `民國短格式（${formatCalendarDate('roc-short')}）` },
    { v: 'gregorian', t: `西元年（${formatCalendarDate('gregorian')}）` },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    signDateSelect.append(o);
  });

  signDateCheck.addEventListener('change', () => {
    signDateSelect.hidden = !signDateCheck.checked;
    drawStage();
  });
  signDateSelect.addEventListener('change', () => {
    drawStage();
  });
  signDateBox.append(signDateCheckLabel, signDateSelect);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'sign-run-btn');
  runBtn.disabled = true;
  runBtn.textContent = '套用簽名並儲存 PDF';
  runBtn.addEventListener('click', () => {
    void handleSaveSignedPdf();
  });

  leftCol.append(modeTabs, drawBox, uploadBox, placedSection, signDateBox, runBtn);

  // 右側：互動簽名預覽畫布
  const rightCol = document.createElement('div');
  rightCol.className = 'sign-stage-col';
  const stageHint = document.createElement('p');
  stageHint.className = 'field-group__hint';
  stageHint.textContent = '提示：點選簽名可拖曳移動，拖拉右下角方塊可調整大小。';
  const stageCanvas = document.createElement('canvas');
  stageCanvas.className = 'sign-stage-canvas';
  stageCanvas.width = 480;
  stageCanvas.height = 640;
  stageCanvas.setAttribute('data-testid', 'sign-stage-canvas');
  rightCol.append(stageHint, stageCanvas);

  editor.append(leftCol, rightCol);
  panel.append(toolbar, editor);
  shell.workspace.append(dropzone.element, panel);

  // 右側畫布拖曳與拉角縮放邏輯
  let dragMode: 'none' | 'move' | 'resize' = 'none';
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOrig = { xRatio: 0, yRatio: 0, widthRatio: 0, heightRatio: 0 };

  function visiblePlacementsOnCurrentPage(): PlacedSignatureState[] {
    return placements.filter((p) => p.pageNumber === 0 || p.pageNumber === currentPage);
  }

  function getStageCoords(e: PointerEvent): { x: number; y: number } {
    const rect = stageCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * stageCanvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * stageCanvas.height,
    };
  }

  stageCanvas.addEventListener('pointerdown', (e) => {
    const { x, y } = getStageCoords(e);
    const w = stageCanvas.width;
    const h = stageCanvas.height;
    const list = visiblePlacementsOnCurrentPage();

    // 逆序檢查（最上層優先）
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const p = list[i];
      const px = p.xRatio * w;
      const py = p.yRatio * h;
      const pw = p.widthRatio * w;
      const ph = p.heightRatio * h;

      // 檢查右下角縮放控制點
      if (Math.abs(x - (px + pw)) <= 16 && Math.abs(y - (py + ph)) <= 16) {
        selectedPlacementUid = p.uid;
        dragMode = 'resize';
        dragStartX = x;
        dragStartY = y;
        dragOrig = {
          xRatio: p.xRatio,
          yRatio: p.yRatio,
          widthRatio: p.widthRatio,
          heightRatio: p.heightRatio,
        };
        stageCanvas.setPointerCapture(e.pointerId);
        drawStage();
        renderPlacedList();
        return;
      }

      if (x >= px && x <= px + pw && y >= py && y <= py + ph) {
        selectedPlacementUid = p.uid;
        dragMode = 'move';
        dragStartX = x;
        dragStartY = y;
        dragOrig = {
          xRatio: p.xRatio,
          yRatio: p.yRatio,
          widthRatio: p.widthRatio,
          heightRatio: p.heightRatio,
        };
        stageCanvas.setPointerCapture(e.pointerId);
        drawStage();
        renderPlacedList();
        return;
      }
    }

    selectedPlacementUid = null;
    drawStage();
    renderPlacedList();
  });

  stageCanvas.addEventListener('pointermove', (e) => {
    if (dragMode === 'none' || !selectedPlacementUid) return;
    const target = placements.find((p) => p.uid === selectedPlacementUid);
    if (!target) return;

    const { x, y } = getStageCoords(e);
    const dx = (x - dragStartX) / Math.max(1, stageCanvas.width);
    const dy = (y - dragStartY) / Math.max(1, stageCanvas.height);

    if (dragMode === 'move') {
      target.xRatio = Math.max(0, Math.min(1 - target.widthRatio, dragOrig.xRatio + dx));
      target.yRatio = Math.max(0, Math.min(1 - target.heightRatio, dragOrig.yRatio + dy));
    } else if (dragMode === 'resize') {
      const aspect = dragOrig.heightRatio / Math.max(0.01, dragOrig.widthRatio);
      const nextW = Math.max(0.06, Math.min(1 - dragOrig.xRatio, dragOrig.widthRatio + dx));
      const nextH = Math.min(1 - dragOrig.yRatio, nextW * aspect);
      target.widthRatio = nextH / aspect;
      target.heightRatio = nextH;
    }

    drawStage();
  });

  const endStageDrag = () => {
    dragMode = 'none';
  };
  stageCanvas.addEventListener('pointerup', endStageDrag);
  stageCanvas.addEventListener('pointercancel', endStageDrag);

  function drawStage(): void {
    const ctx = stageCanvas.getContext('2d');
    if (!ctx || !currentPageImg) return;

    const maxW = 540;
    const maxH = 680;
    const scale = Math.min(maxW / currentPageImg.width, maxH / currentPageImg.height);
    const dw = Math.max(1, Math.round(currentPageImg.width * scale));
    const dh = Math.max(1, Math.round(currentPageImg.height * scale));
    if (stageCanvas.width !== dw || stageCanvas.height !== dh) {
      stageCanvas.width = dw;
      stageCanvas.height = dh;
    }

    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(currentPageImg, 0, 0, dw, dh);

    for (const p of visiblePlacementsOnCurrentPage()) {
      const asset = assets.get(p.assetId);
      if (!asset) continue;
      const px = p.xRatio * dw;
      const py = p.yRatio * dh;
      const pw = p.widthRatio * dw;
      const ph = p.heightRatio * dh;

      ctx.drawImage(asset.imgEl, px, py, pw, ph);

      if (signDateCheck.checked) {
        const dateStr = formatCalendarDate(signDateSelect.value as DateCalendarMode);
        const dateFontPx = Math.max(10, Math.min(14, Math.round(ph * 0.28)));
        ctx.save();
        ctx.font = `${dateFontPx}px "Noto Sans TC", sans-serif`;
        ctx.fillStyle = '#26323c';
        ctx.textBaseline = 'top';
        ctx.fillText(dateStr, px, py + ph + 3);
        ctx.restore();
      }

      const isSel = p.uid === selectedPlacementUid;
      ctx.save();
      ctx.strokeStyle = isSel ? '#195d63' : 'rgba(25, 93, 99, 0.5)';
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(px, py, pw, ph);

      if (isSel) {
        ctx.setLineDash([]);
        ctx.fillStyle = '#195d63';
        ctx.fillRect(px + pw - 7, py + ph - 7, 14, 14);
      }
      ctx.restore();
    }
  }

  function renderPlacedList(): void {
    placedList.replaceChildren();
    runBtn.disabled = isBusy || !fileBytes || placements.length === 0;

    if (placements.length === 0) {
      const li = document.createElement('li');
      li.className = 'sign-placed-list__empty';
      li.textContent = '尚未放置簽名。請先手寫或上傳圖片後點選「放置到目前頁」。';
      placedList.append(li);
      return;
    }

    placements.forEach((p, idx) => {
      const asset = assets.get(p.assetId);
      const li = document.createElement('li');
      li.className =
        p.uid === selectedPlacementUid
          ? 'sign-placed-item sign-placed-item--active'
          : 'sign-placed-item';

      const info = document.createElement('span');
      info.textContent = `#${idx + 1} ${asset?.label ?? '簽名'} · ${p.pageNumber === 0 ? '全部頁面' : `第 ${p.pageNumber} 頁`}`;

      const btns = document.createElement('div');
      btns.className = 'sign-placed-item__btns';

      const scopeToggle = document.createElement('button');
      scopeToggle.type = 'button';
      scopeToggle.className = 'btn btn--ghost btn--sm';
      scopeToggle.textContent = p.pageNumber === 0 ? '僅目前頁' : '套用全部頁';
      scopeToggle.addEventListener('click', () => {
        p.pageNumber = p.pageNumber === 0 ? currentPage : 0;
        drawStage();
        renderPlacedList();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--ghost btn--sm';
      delBtn.textContent = '移除';
      delBtn.addEventListener('click', () => {
        placements = placements.filter((item) => item.uid !== p.uid);
        if (selectedPlacementUid === p.uid) selectedPlacementUid = null;
        drawStage();
        renderPlacedList();
      });

      btns.append(scopeToggle, delBtn);
      li.append(info, btns);
      placedList.append(li);
    });
  }

  async function registerAssetAndPlace(
    label: string,
    bytes: Uint8Array,
    mimeType: 'image/png' | 'image/jpeg',
    imgW: number,
    imgH: number,
    pageNumber: number,
  ): Promise<void> {
    const safeCopy = new Uint8Array(bytes.byteLength);
    safeCopy.set(bytes);
    const blobUrl = URL.createObjectURL(new Blob([safeCopy], { type: mimeType }));
    const imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('簽名圖檔載入失敗'));
      el.src = blobUrl;
    });

    const id = `sig-asset-${assetSeq++}`;
    assets.set(id, { id, label, bytes, mimeType, width: imgW, height: imgH, blobUrl, imgEl });

    const pageW = stageCanvas.width || 480;
    const pageH = stageCanvas.height || 640;
    const widthRatio = 0.28;
    const heightRatio = Math.min(
      0.35,
      Math.max(0.05, (widthRatio * pageW * (imgH / Math.max(1, imgW))) / Math.max(1, pageH)),
    );

    const offsetStep = (placements.length % 4) * 0.04;
    const placement: PlacedSignatureState = {
      uid: `sig-place-${placeSeq++}`,
      assetId: id,
      pageNumber,
      xRatio: Math.min(0.65, 0.58 - offsetStep),
      yRatio: Math.min(0.82, 0.72 - offsetStep),
      widthRatio,
      heightRatio,
    };
    placements.push(placement);
    selectedPlacementUid = placement.uid;
    drawStage();
    renderPlacedList();
  }

  async function addDrawnSignature(targetPage: number): Promise<void> {
    shell.clearAlerts();
    if (!hasStrokes) {
      shell.pushAlert({
        variant: 'warning',
        title: '簽名板目前為空白',
        message: '請先在上方手寫簽名板中簽寫名字，再放置到頁面。',
      });
      return;
    }

    const cropped = cropTransparentCanvas(padCanvas);
    if (!cropped) {
      shell.pushAlert({
        variant: 'warning',
        title: '簽名板目前為空白',
        message: '請先在手寫簽名板中畫出筆畫。',
      });
      return;
    }

    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        cropped.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!blob) return;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await registerAssetAndPlace('手寫簽名', bytes, 'image/png', cropped.width, cropped.height, targetPage);
    } finally {
      cropped.width = 0;
      cropped.height = 0;
    }
  }

  async function addUploadedSignature(targetPage: number): Promise<void> {
    shell.clearAlerts();
    if (!uploadedProcessedBytes || !uploadedProcessedMime) {
      shell.pushAlert({
        variant: 'warning',
        title: '尚未選擇簽名圖片',
        message: '請先上傳 PNG 或 JPG 簽名圖檔。',
      });
      return;
    }

    const label = removeBgCheck.checked
      ? `${uploadedRawName || '圖片簽名'}（已去背）`
      : uploadedRawName || '圖片簽名';
    await registerAssetAndPlace(
      label,
      uploadedProcessedBytes,
      uploadedProcessedMime,
      uploadedProcessedDims.w,
      uploadedProcessedDims.h,
      targetPage,
    );
  }

  async function goToPage(pageNum: number): Promise<void> {
    if (!session) return;
    currentPage = Math.max(1, Math.min(totalPages, pageNum));
    pageIndicator.textContent = `第 ${currentPage} / ${totalPages} 頁`;
    prevPageBtn.disabled = currentPage <= 1;
    nextPageBtn.disabled = currentPage >= totalPages;

    const token = ++renderSeq;
    const handle = session.renderPage(currentPage, 560);
    const blobUrl = await handle.promise;
    if (token !== renderSeq || !blobUrl) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      return;
    }

    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = blobUrl;
    });
    if (token !== renderSeq || !img) {
      URL.revokeObjectURL(blobUrl);
      return;
    }

    if (currentPageBlobUrl) URL.revokeObjectURL(currentPageBlobUrl);
    currentPageBlobUrl = blobUrl;
    currentPageImg = img;
    drawStage();
  }

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function releaseAssets(): void {
    for (const a of assets.values()) URL.revokeObjectURL(a.blobUrl);
    assets.clear();
  }

  async function loadPdfFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    dropzone.setDisabled(true);
    shell.progress.setVisible(true);
    shell.progress.setProgress(25, `正在讀取「${file.name}」...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = await openPdfThumbnailSession(bytes, file.name, 'sign-src');

      const prevSession = session;
      session = opened.session;
      if (prevSession) void prevSession.destroy();

      fileName = file.name;
      fileBytes = bytes;
      totalPages = opened.items.length;
      placements = [];
      selectedPlacementUid = null;

      summary.textContent = `${fileName} · 共 ${totalPages} 頁 · ${formatFileSize(file.size)}`;
      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      renderPlacedList();
      await goToPage(1);
    } catch (err) {
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      dropzone.setDisabled(false);
      shell.progress.setVisible(false);
      renderPlacedList();
    }
  }

  async function handleSaveSignedPdf(): Promise<void> {
    if (isBusy || !fileBytes || placements.length === 0) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(10, '正在背景寫入簽名...');
    renderPlacedList();

    try {
      const assetInputs: SignatureImageAsset[] = Array.from(assets.values()).map((a) => ({
        id: a.id,
        bytes: a.bytes,
        mimeType: a.mimeType,
      }));
      const attachedDate = signDateCheck.checked
        ? formatCalendarDate(signDateSelect.value as DateCalendarMode)
        : undefined;
      const placementInputs: SignaturePlacement[] = placements.map((p) => ({
        assetId: p.assetId,
        pageNumber: p.pageNumber,
        xRatio: p.xRatio,
        yRatio: p.yRatio,
        widthRatio: p.widthRatio,
        heightRatio: p.heightRatio,
        dateText: attachedDate,
      }));

      const res = await runSignPdfInWorker(
        { name: fileName, bytes: fileBytes },
        assetInputs,
        placementInputs,
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_已簽名.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已將簽名寫入 ${res.signedPagesCount} 頁（共放置 ${res.totalSignaturesPlaced} 處，此為視覺簽名、非數位憑證簽章）。`,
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
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
      shell.setActiveStep(1);
    } finally {
      isBusy = false;
      shell.progress.setVisible(false);
      renderPlacedList();
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      renderSeq += 1;
      if (currentPageBlobUrl) URL.revokeObjectURL(currentPageBlobUrl);
      if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
      releaseAssets();
      releaseResultPreviews();
      if (session) {
        void session.destroy();
        session = null;
      }
      padCanvas.width = 0;
      padCanvas.height = 0;
      stageCanvas.width = 0;
      stageCanvas.height = 0;
      fileBytes = null;
    },
  };
}
