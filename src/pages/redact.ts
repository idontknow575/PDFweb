import { createAlertBanner } from '../components/alert-banner';
import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import {
  openPdfThumbnailSession,
  type PdfThumbnailSession,
} from '../components/page-thumbnail-grid';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { extractPageStructure, type PageTextInput } from '../lib/pdf-to-markdown';
import { scanPagesForTaiwanPii, type DetectedPiiMatch } from '../lib/pii-detector';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { openPdfDocument, renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import type { RedactedRasterPage } from '../lib/stage4-ops';
import { runInspectRedactRisksInWorker, runRedactPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

interface RedactionBox {
  id: string;
  pageNumber: number; // 1-based
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
}

const REDACT_DPI = 200;
const MAX_RASTER_EDGE_PX = 4200;

export function renderRedactPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.redact;
  const shell = createToolShell({
    icon: 'redact',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  // 依規格於畫面明確提醒
  const warningBanner = createAlertBanner({
    variant: 'warning',
    title: copy.warning.title,
    message: copy.warning.message,
    suggestion: copy.warning.suggestion,
  });
  warningBanner.setAttribute('data-testid', 'redact-warning');
  shell.workspace.append(warningBanner);

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let totalPages = 0;
  let currentPage = 1;
  let currentPageImg: HTMLImageElement | null = null;
  let currentPageBlobUrl: string | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;
  let disposed = false;
  let renderSeq = 0;

  let boxes: RedactionBox[] = [];
  let selectedId: string | null = null;
  let boxSeq = 1;
  let detectedPii: DetectedPiiMatch[] = [];
  const selectedPiiIds = new Set<string>();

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

  // 頂部工具列與分頁
  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'redact-summary');

  const pager = document.createElement('div');
  pager.className = 'merge-toolbar__actions';

  const prevPageBtn = document.createElement('button');
  prevPageBtn.type = 'button';
  prevPageBtn.className = 'btn btn--secondary btn--sm';
  prevPageBtn.setAttribute('data-testid', 'redact-prev-page');
  prevPageBtn.textContent = UI_COPY.common.prevPage;
  prevPageBtn.addEventListener('click', () => {
    if (currentPage > 1) void goToPage(currentPage - 1);
  });

  const pageIndicator = document.createElement('span');
  pageIndicator.className = 'meta-chip';
  pageIndicator.setAttribute('data-testid', 'redact-page-indicator');

  const nextPageBtn = document.createElement('button');
  nextPageBtn.type = 'button';
  nextPageBtn.className = 'btn btn--secondary btn--sm';
  nextPageBtn.setAttribute('data-testid', 'redact-next-page');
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

  // 主工作區
  const editor = document.createElement('div');
  editor.className = 'sign-editor';

  const leftCol = document.createElement('div');
  leftCol.className = 'sign-controls';

  const guideText = document.createElement('p');
  guideText.className = 'field-group__hint';
  guideText.textContent = copy.guideText;

  // 個資自動偵測建議（台灣身分證字號檢查碼驗證 + 手機號碼）
  const piiBox = document.createElement('div');
  piiBox.className = 'edit-subpanel';

  const piiHead = document.createElement('div');
  piiHead.className = 'redact-list-header';
  const piiTitle = document.createElement('span');
  piiTitle.className = 'field-group__label';
  piiTitle.textContent = copy.piiTitle;
  const scanPiiBtn = document.createElement('button');
  scanPiiBtn.type = 'button';
  scanPiiBtn.className = 'btn btn--secondary btn--sm';
  scanPiiBtn.setAttribute('data-testid', 'redact-scan-pii-btn');
  scanPiiBtn.textContent = copy.scanPiiBtn;
  scanPiiBtn.addEventListener('click', () => {
    void handleScanPii();
  });
  piiHead.append(piiTitle, scanPiiBtn);

  const piiResultsWrap = document.createElement('div');
  piiResultsWrap.className = 'form-stack';
  piiResultsWrap.hidden = true;
  piiResultsWrap.setAttribute('data-testid', 'redact-pii-panel');

  const piiStatus = document.createElement('p');
  piiStatus.className = 'field-group__hint';
  piiStatus.setAttribute('data-testid', 'redact-pii-status');

  const piiList = document.createElement('ul');
  piiList.className = 'sign-placed-list';
  piiList.setAttribute('data-testid', 'redact-pii-list');

  const applyPiiBtn = document.createElement('button');
  applyPiiBtn.type = 'button';
  applyPiiBtn.className = 'btn btn--secondary btn--sm';
  applyPiiBtn.setAttribute('data-testid', 'redact-apply-pii-btn');
  applyPiiBtn.textContent = copy.applyPiiBtn;
  applyPiiBtn.hidden = true;
  applyPiiBtn.addEventListener('click', () => {
    applySelectedPiiMatches();
  });

  piiResultsWrap.append(piiStatus, piiList, applyPiiBtn);
  piiBox.append(piiHead, piiResultsWrap);

  // 選用：整份文件全部頁面一併轉為影像
  const allPagesLabel = document.createElement('label');
  allPagesLabel.className = 'checkbox-row';
  const allPagesCheck = document.createElement('input');
  allPagesCheck.type = 'checkbox';
  allPagesCheck.checked = false;
  allPagesCheck.setAttribute('data-testid', 'redact-all-pages');
  allPagesCheck.addEventListener('change', () => {
    renderBoxList();
  });
  const allPagesText = document.createElement('span');
  allPagesText.textContent = copy.allPagesLabel;
  allPagesLabel.append(allPagesCheck, allPagesText);

  const listHeader = document.createElement('div');
  listHeader.className = 'redact-list-header';
  const listTitle = document.createElement('p');
  listTitle.className = 'field-group__label';
  listTitle.textContent = copy.listTitle;
  const clearPageBtn = document.createElement('button');
  clearPageBtn.type = 'button';
  clearPageBtn.className = 'btn btn--ghost btn--sm';
  clearPageBtn.setAttribute('data-testid', 'redact-clear-page');
  clearPageBtn.textContent = copy.clearPageBtn;
  clearPageBtn.addEventListener('click', () => {
    boxes = boxes.filter((b) => b.pageNumber !== currentPage);
    if (selectedId && !boxes.some((b) => b.id === selectedId)) {
      selectedId = null;
    }
    drawStage();
    renderBoxList();
  });
  listHeader.append(listTitle, clearPageBtn);

  const boxList = document.createElement('ul');
  boxList.className = 'sign-placed-list';
  boxList.setAttribute('data-testid', 'redact-box-list');

  const cleanChecklist = document.createElement('div');
  cleanChecklist.className = 'edit-subpanel';
  const cleanTitle = document.createElement('p');
  cleanTitle.className = 'field-group__label';
  cleanTitle.textContent = copy.cleanTitle;
  const cleanDesc = document.createElement('p');
  cleanDesc.className = 'field-group__hint';
  cleanDesc.textContent = copy.cleanDesc;
  cleanChecklist.append(cleanTitle, cleanDesc);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'redact-run-btn');
  runBtn.disabled = true;
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleApplyRedaction();
  });

  leftCol.append(guideText, piiBox, allPagesLabel, listHeader, boxList, cleanChecklist, runBtn);

  // 右側互動框選畫布
  const rightCol = document.createElement('div');
  rightCol.className = 'sign-stage-col';
  const stageHint = document.createElement('p');
  stageHint.className = 'field-group__hint';
  stageHint.textContent = copy.stageHint;

  const stageCanvas = document.createElement('canvas');
  stageCanvas.className = 'sign-stage-canvas redact-stage-canvas';
  stageCanvas.width = 480;
  stageCanvas.height = 640;
  stageCanvas.setAttribute('data-testid', 'redact-stage-canvas');
  rightCol.append(stageHint, stageCanvas);

  editor.append(leftCol, rightCol);
  panel.append(toolbar, editor);
  shell.workspace.append(dropzone.element, panel);

  // Pointer Events：畫新黑框 / 移動 / 縮放
  let dragMode: 'none' | 'draw' | 'move' | 'resize' = 'none';
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOrig = { xRatio: 0, yRatio: 0, widthRatio: 0, heightRatio: 0 };
  let activeDrawBox: RedactionBox | null = null;

  function visibleBoxes(): RedactionBox[] {
    return boxes.filter((b) => b.pageNumber === currentPage);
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
    const w = Math.max(1, stageCanvas.width);
    const h = Math.max(1, stageCanvas.height);

    // 檢查是否命中既有黑框或其縮放角
    const list = visibleBoxes();
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const b = list[i];
      const bx = b.xRatio * w;
      const by = b.yRatio * h;
      const bw = b.widthRatio * w;
      const bh = b.heightRatio * h;

      if (Math.abs(x - (bx + bw)) <= 16 && Math.abs(y - (by + bh)) <= 16) {
        selectedId = b.id;
        dragMode = 'resize';
        dragStartX = x;
        dragStartY = y;
        dragOrig = {
          xRatio: b.xRatio,
          yRatio: b.yRatio,
          widthRatio: b.widthRatio,
          heightRatio: b.heightRatio,
        };
        stageCanvas.setPointerCapture(e.pointerId);
        drawStage();
        renderBoxList();
        return;
      }

      if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
        selectedId = b.id;
        dragMode = 'move';
        dragStartX = x;
        dragStartY = y;
        dragOrig = {
          xRatio: b.xRatio,
          yRatio: b.yRatio,
          widthRatio: b.widthRatio,
          heightRatio: b.heightRatio,
        };
        stageCanvas.setPointerCapture(e.pointerId);
        drawStage();
        renderBoxList();
        return;
      }
    }

    // 空白處開始拖曳繪製新密文框
    const newBox: RedactionBox = {
      id: `redact-box-${boxSeq++}`,
      pageNumber: currentPage,
      xRatio: x / w,
      yRatio: y / h,
      widthRatio: 0,
      heightRatio: 0,
    };
    boxes.push(newBox);
    selectedId = newBox.id;
    activeDrawBox = newBox;
    dragMode = 'draw';
    dragStartX = x;
    dragStartY = y;
    stageCanvas.setPointerCapture(e.pointerId);
    drawStage();
    renderBoxList();
  });

  stageCanvas.addEventListener('pointermove', (e) => {
    if (dragMode === 'none') return;
    const { x, y } = getStageCoords(e);
    const w = Math.max(1, stageCanvas.width);
    const h = Math.max(1, stageCanvas.height);

    if (dragMode === 'draw' && activeDrawBox) {
      const minX = Math.max(0, Math.min(dragStartX, x));
      const minY = Math.max(0, Math.min(dragStartY, y));
      const maxX = Math.min(w, Math.max(dragStartX, x));
      const maxY = Math.min(h, Math.max(dragStartY, y));
      activeDrawBox.xRatio = minX / w;
      activeDrawBox.yRatio = minY / h;
      activeDrawBox.widthRatio = (maxX - minX) / w;
      activeDrawBox.heightRatio = (maxY - minY) / h;
      drawStage();
      return;
    }

    const sel = boxes.find((b) => b.id === selectedId);
    if (!sel) return;
    const dx = (x - dragStartX) / w;
    const dy = (y - dragStartY) / h;

    if (dragMode === 'move') {
      sel.xRatio = Math.max(0, Math.min(1 - sel.widthRatio, dragOrig.xRatio + dx));
      sel.yRatio = Math.max(0, Math.min(1 - sel.heightRatio, dragOrig.yRatio + dy));
    } else if (dragMode === 'resize') {
      sel.widthRatio = Math.max(0.03, Math.min(1 - dragOrig.xRatio, dragOrig.widthRatio + dx));
      sel.heightRatio = Math.max(0.02, Math.min(1 - dragOrig.yRatio, dragOrig.heightRatio + dy));
    }
    drawStage();
  });

  const endDrag = () => {
    if (dragMode === 'draw' && activeDrawBox) {
      // 若拖曳面積極小（誤觸點擊），移除該無效框
      if (activeDrawBox.widthRatio < 0.015 || activeDrawBox.heightRatio < 0.01) {
        boxes = boxes.filter((b) => b.id !== activeDrawBox!.id);
        if (selectedId === activeDrawBox.id) selectedId = null;
      }
      activeDrawBox = null;
      drawStage();
      renderBoxList();
    }
    dragMode = 'none';
  };
  stageCanvas.addEventListener('pointerup', endDrag);
  stageCanvas.addEventListener('pointercancel', endDrag);

  function drawStage(): void {
    const ctx = stageCanvas.getContext('2d');
    if (!ctx || !currentPageImg) return;

    const maxW = 560;
    const maxH = 700;
    const scale = Math.min(maxW / currentPageImg.width, maxH / currentPageImg.height);
    const dw = Math.max(1, Math.round(currentPageImg.width * scale));
    const dh = Math.max(1, Math.round(currentPageImg.height * scale));
    if (stageCanvas.width !== dw || stageCanvas.height !== dh) {
      stageCanvas.width = dw;
      stageCanvas.height = dh;
    }

    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(currentPageImg, 0, 0, dw, dh);

    for (const b of visibleBoxes()) {
      const bx = b.xRatio * dw;
      const by = b.yRatio * dh;
      const bw = b.widthRatio * dw;
      const bh = b.heightRatio * dh;

      ctx.save();
      ctx.fillStyle = '#000000';
      ctx.fillRect(bx, by, bw, bh);

      const isSel = b.id === selectedId;
      ctx.strokeStyle = isSel ? '#f59e0b' : '#b93125';
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.strokeRect(bx, by, bw, bh);

      if (isSel) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(bx + bw - 6, by + bh - 6, 12, 12);
      }
      ctx.restore();
    }
  }

  function renderBoxList(): void {
    boxList.replaceChildren();
    const canRun = !isBusy && Boolean(fileBytes) && (boxes.length > 0 || allPagesCheck.checked);
    runBtn.disabled = !canRun;
    clearPageBtn.disabled = isBusy || visibleBoxes().length === 0;

    if (boxes.length === 0) {
      const li = document.createElement('li');
      li.className = 'sign-placed-list__empty';
      li.textContent = allPagesCheck.checked
        ? '目前未畫遮蔽框，但已勾選「整份文件所有頁面轉為影像」，執行後仍會重建並清除所有中繼資料。'
        : '尚未畫出遮蔽黑框。請在右側頁面上拖曳框選要永久遮蔽的區域。';
      boxList.append(li);
      return;
    }

    boxes.forEach((b, idx) => {
      const li = document.createElement('li');
      li.className =
        b.id === selectedId ? 'sign-placed-item sign-placed-item--active' : 'sign-placed-item';

      const info = document.createElement('button');
      info.type = 'button';
      info.className = 'edit-ann-jump';
      info.textContent = `#${idx + 1} 遮蔽區 · 第 ${b.pageNumber} 頁`;
      info.addEventListener('click', () => {
        selectedId = b.id;
        if (b.pageNumber !== currentPage) {
          void goToPage(b.pageNumber);
        } else {
          drawStage();
          renderBoxList();
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--ghost btn--sm';
      delBtn.textContent = '移除';
      delBtn.addEventListener('click', () => {
        boxes = boxes.filter((item) => item.id !== b.id);
        if (selectedId === b.id) selectedId = null;
        drawStage();
        renderBoxList();
      });

      li.append(info, delBtn);
      boxList.append(li);
    });
  }

  async function goToPage(pageNum: number): Promise<void> {
    if (!session) return;
    currentPage = Math.max(1, Math.min(totalPages, pageNum));
    pageIndicator.textContent = `第 ${currentPage} / ${totalPages} 頁`;
    prevPageBtn.disabled = currentPage <= 1;
    nextPageBtn.disabled = currentPage >= totalPages;

    const seq = ++renderSeq;
    const handle = session.renderPage(currentPage, 620);
    const blobUrl = await handle.promise;
    if (seq !== renderSeq || !blobUrl) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      return;
    }

    if (currentPageBlobUrl) {
      URL.revokeObjectURL(currentPageBlobUrl);
    }
    currentPageBlobUrl = blobUrl;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('預覽頁載入失敗'));
      el.src = blobUrl;
    });

    if (seq !== renderSeq) return;
    currentPageImg = img;
    drawStage();
    renderBoxList();
  }

  function clearResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function clearResources(): void {
    clearResultPreviews();
    if (currentPageBlobUrl) {
      URL.revokeObjectURL(currentPageBlobUrl);
      currentPageBlobUrl = null;
    }
    currentPageImg = null;
    if (session) {
      void session.destroy();
      session = null;
    }
  }

  function renderPiiList(): void {
    piiList.replaceChildren();
    applyPiiBtn.hidden = detectedPii.length === 0;
    applyPiiBtn.disabled = selectedPiiIds.size === 0;

    for (const item of detectedPii) {
      const li = document.createElement('li');
      li.className = 'sign-placed-item';

      const checkLabel = document.createElement('label');
      checkLabel.className = 'checkbox-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedPiiIds.has(item.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedPiiIds.add(item.id);
        else selectedPiiIds.delete(item.id);
        applyPiiBtn.disabled = selectedPiiIds.size === 0;
      });
      const txt = document.createElement('span');
      txt.textContent = `第 ${item.pageNumber} 頁 · ${item.kindLabel} · ${item.maskedPreview}`;
      checkLabel.append(cb, txt);

      li.append(checkLabel);
      piiList.append(li);
    }
  }

  async function handleScanPii(): Promise<void> {
    if (!fileBytes || isBusy) return;
    isBusy = true;
    scanPiiBtn.disabled = true;
    shell.clearAlerts();
    shell.progress.setVisible(true);
    shell.progress.setProgress(15, '正在掃描台灣身分證字號與手機號碼...');

    try {
      const { doc, destroy } = await openPdfDocument(fileBytes, fileName);
      const pagesInput: PageTextInput[] = [];
      try {
        for (let p = 1; p <= doc.numPages; p += 1) {
          if (disposed) return;
          shell.progress.setProgress(
            Math.round(15 + (p / doc.numPages) * 75),
            `正在掃描第 ${p} / ${doc.numPages} 頁文字層...`,
          );
          const page = await doc.getPage(p);
          try {
            pagesInput.push(await extractPageStructure(page, p));
          } finally {
            page.cleanup();
          }
        }
      } finally {
        await destroy();
      }
      if (disposed) return;

      const scan = scanPagesForTaiwanPii(pagesInput);
      detectedPii = scan.matches;
      selectedPiiIds.clear();
      for (const m of detectedPii) selectedPiiIds.add(m.id);

      piiResultsWrap.hidden = false;
      if (!scan.hasTextLayer) {
        piiStatus.textContent = '此檔無可讀取文字，請改用手動框選或先執行 OCR。';
      } else if (detectedPii.length === 0) {
        piiStatus.textContent = '未偵測到符合格式的台灣身分證字號或手機號碼。';
      } else {
        piiStatus.textContent = `共偵測到 ${detectedPii.length} 筆常見個資，確認後可一鍵套用為遮蔽黑框：`;
      }
      renderPiiList();
    } catch (err) {
      if (disposed) return;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      if (!disposed) {
        scanPiiBtn.disabled = false;
        shell.progress.setVisible(false);
      }
    }
  }

  function applySelectedPiiMatches(): void {
    const chosen = detectedPii.filter((m) => selectedPiiIds.has(m.id));
    if (chosen.length === 0) return;

    let firstPage = currentPage;
    let added = 0;
    for (const m of chosen) {
      const duplicate = boxes.some(
        (b) =>
          b.pageNumber === m.pageNumber &&
          Math.abs(b.xRatio - m.xRatio) < 0.015 &&
          Math.abs(b.yRatio - m.yRatio) < 0.015,
      );
      if (duplicate) continue;
      const newBox: RedactionBox = {
        id: `redact-box-${boxSeq++}`,
        pageNumber: m.pageNumber,
        xRatio: m.xRatio,
        yRatio: m.yRatio,
        widthRatio: m.widthRatio,
        heightRatio: m.heightRatio,
      };
      boxes.push(newBox);
      if (added === 0) {
        firstPage = m.pageNumber;
        selectedId = newBox.id;
      }
      added += 1;
    }

    if (firstPage !== currentPage) {
      void goToPage(firstPage);
    } else {
      drawStage();
      renderBoxList();
    }
  }

  function resetTool(): void {
    clearResources();
    fileName = '';
    fileBytes = null;
    totalPages = 0;
    boxes = [];
    selectedId = null;
    detectedPii = [];
    selectedPiiIds.clear();
    piiResultsWrap.hidden = true;
    allPagesCheck.checked = false;
    panel.hidden = true;
    dropzone.element.hidden = false;
    shell.result.hidden = true;
    shell.result.replaceChildren();
    shell.clearAlerts();
    shell.setActiveStep(0);
  }

  async function loadPdfFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    clearResources();

    try {
      shell.setActiveStep(0);
      shell.progress.setVisible(true);
      shell.progress.setProgress(25, `正在開啟「${file.name}」...`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (disposed) return;
      const opened = await openPdfThumbnailSession(bytes, file.name, 'redact-src');
      if (disposed) {
        void opened.session.destroy();
        return;
      }

      fileName = file.name;
      fileBytes = bytes;
      session = opened.session;
      totalPages = opened.items.length;
      boxes = [];
      selectedId = null;
      detectedPii = [];
      selectedPiiIds.clear();
      piiResultsWrap.hidden = true;

      summary.textContent = `${file.name} · 共 ${totalPages} 頁（${formatFileSize(bytes.byteLength)}）`;
      dropzone.element.hidden = true;
      panel.hidden = false;
      shell.setActiveStep(1);
      await goToPage(1);
      if (disposed) return;
      renderBoxList();
    } catch (err) {
      if (disposed) return;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      if (!disposed) {
        shell.progress.setVisible(false);
        renderBoxList();
      }
    }
  }

  async function handleApplyRedaction(): Promise<void> {
    if (!fileBytes || isBusy) return;
    const targetPageSet = new Set<number>();
    if (allPagesCheck.checked) {
      for (let p = 1; p <= totalPages; p += 1) targetPageSet.add(p);
    } else {
      for (const b of boxes) targetPageSet.add(b.pageNumber);
    }

    if (targetPageSet.size === 0) return;

    isBusy = true;
    runBtn.disabled = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    clearResultPreviews();

    const rasterizedPages: RedactedRasterPage[] = [];

    try {
      shell.setActiveStep(2);
      shell.progress.setVisible(true);
      shell.progress.setProgress(3, '正在檢查裁切邊界與隱藏圖層風險...');

      // 若未標記頁含有小於 MediaBox 的 CropBox 或 /OCProperties 隱藏圖層，自動納入 200 DPI 點陣化防漏
      if (!allPagesCheck.checked) {
        const risks = await runInspectRedactRisksInWorker({ name: fileName, bytes: fileBytes });
        if (disposed) return;
        for (const p of risks.pagesRequiringRasterization) {
          if (p >= 1 && p <= totalPages) {
            targetPageSet.add(p);
          }
        }
      }

      const targetPages = Array.from(targetPageSet).sort((a, b) => a - b);
      shell.progress.setProgress(5, '正在以 200 DPI 渲染密文頁面並燒入黑框...');

      const { doc, destroy } = await openPdfDocument(fileBytes, fileName);
      try {
        for (let i = 0; i < targetPages.length; i += 1) {
          if (disposed) return;
          const pageNum = targetPages[i];
          const pct = Math.round(8 + (i / targetPages.length) * 52);
          shell.progress.setProgress(
            pct,
            `正在將第 ${pageNum} 頁轉為 200 DPI 影像並燒入黑框 (${i + 1} / ${targetPages.length})...`,
          );

          const page = await doc.getPage(pageNum);
          const canvas = document.createElement('canvas');
          try {
            const baseVp = page.getViewport({ scale: 1 });
            const desiredScale = REDACT_DPI / 72;
            const maxDim = Math.max(baseVp.width, baseVp.height, 1);
            const safeScale = Math.min(desiredScale, MAX_RASTER_EDGE_PX / maxDim);
            const vp = page.getViewport({ scale: safeScale });

            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              throw new Error('瀏覽器無法建立 2D 畫布');
            }

            // 先鋪白底，避免透明區域變黑
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({
              canvas,
              canvasContext: ctx,
              viewport: vp,
            }).promise;

            // 將該頁所有密文黑框實心燒錄進點陣像素（含 2px 安全出血避免字緣滲漏）
            const pageBoxes = boxes.filter((b) => b.pageNumber === pageNum);
            ctx.fillStyle = '#000000';
            for (const b of pageBoxes) {
              const pad = 2;
              const rx = Math.max(0, Math.floor(b.xRatio * canvas.width) - pad);
              const ry = Math.max(0, Math.floor(b.yRatio * canvas.height) - pad);
              const rw = Math.min(
                canvas.width - rx,
                Math.ceil(b.widthRatio * canvas.width) + pad * 2,
              );
              const rh = Math.min(
                canvas.height - ry,
                Math.ceil(b.heightRatio * canvas.height) + pad * 2,
              );
              ctx.fillRect(rx, ry, rw, rh);
            }

            const blob = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob((res) => resolve(res), 'image/jpeg', 0.92),
            );
            if (!blob) {
              throw new Error(`第 ${pageNum} 頁影像編碼失敗`);
            }
            const imageBytes = new Uint8Array(await blob.arrayBuffer());
            rasterizedPages.push({
              pageNumber: pageNum,
              imageBytes,
              mimeType: 'image/jpeg',
              visualWidthPt: baseVp.width,
              visualHeightPt: baseVp.height,
            });
          } finally {
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }
        }
      } finally {
        await destroy();
      }

      if (disposed) return;
      const result = await runRedactPdfInWorker(
        { name: fileName, bytes: fileBytes },
        rasterizedPages,
        (p) => shell.progress.setProgress(Math.round(62 + p.percent * 0.32), p.label),
      );
      if (disposed) return;

      shell.progress.setProgress(96, '正在產生去識別化結果預覽...');
      const previews = await renderPreviewStrip(result.bytes, 6, 130);
      if (disposed) {
        for (const p of previews) URL.revokeObjectURL(p.blobUrl);
        return;
      }
      resultPreviews = previews;

      const base = fileName.replace(/\.pdf$/i, '');
      const downloadPanel = createDownloadPanel({
        bytes: result.bytes,
        defaultFileName: sanitizeOutputFilename(`${base}_密文處理.pdf`),
        pageCount: result.pageCount,
        summaryText: `已重建全新 PDF（共 ${result.pageCount} 頁，其中 ${result.rasterizedPagesCount} 頁轉為 200 DPI 影像，已清除中繼資料／附件／書籤／註解，檔案大小 ${formatFileSize(result.bytes.byteLength)}）`,
        previews: resultPreviews,
        onReset: resetTool,
      });

      shell.result.replaceChildren(downloadPanel);
      shell.result.hidden = false;
      shell.setActiveStep(3);
      shell.pushAlert({
        variant: 'success',
        title: '密文重建完成（請開啟檔案自行確認遮蔽結果）',
        message: `已將 ${result.rasterizedPagesCount} 頁轉為點陣影像並重建全新 PDF，中繼資料、附件、書籤與註解皆已清除。`,
        suggestion: '對外寄出或分享前，請務必下載並開啟檔案再次檢查每一頁的遮蔽範圍。',
      });
      shell.result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      if (disposed) return;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      if (!disposed) {
        shell.progress.setVisible(false);
        renderBoxList();
      }
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      disposed = true;
      renderSeq += 1;
      clearResources();
      stageCanvas.width = 0;
      stageCanvas.height = 0;
    },
  };
}
