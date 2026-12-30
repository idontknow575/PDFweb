import { createAlertBanner } from '../components/alert-banner';
import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import {
  createPageThumbnailGrid,
  openPdfThumbnailSession,
  revokePageThumbnails,
  type PageThumbItem,
  type PdfThumbnailSession,
} from '../components/page-thumbnail-grid';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import type { CropUnit } from '../lib/page-ops';
import { parsePageRange } from '../lib/page-ranges';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import { runCropInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

const MM_TO_PT = 72 / 25.4;

export function renderCropPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.crop;
  const shell = createToolShell({
    icon: 'crop',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  // 畫面上醒目註明「只是隱藏，內容仍在檔案裡」
  const permanentNotice = createAlertBanner({
    variant: 'warning',
    title: copy.warning.title,
    message: copy.warning.message,
    suggestion: copy.warning.suggestion,
  });
  permanentNotice.setAttribute('data-testid', 'crop-privacy-warning');
  shell.workspace.append(permanentNotice);

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let pages: PageThumbItem[] = [];
  let selectedIndex = 0;
  let resultPreviews: PageThumbnailItem[] = [];
  let abortCtrl: AbortController | null = null;
  let isBusy = false;

  let unit: CropUnit = 'percent';
  let topVal = 10;
  let rightVal = 10;
  let bottomVal = 10;
  let leftVal = 10;
  let scope: 'all' | 'custom' = 'all';
  let customRange = '1';

  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      if (files[0]) void loadFile(files[0]);
    },
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'crop-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  const editorLayout = document.createElement('div');
  editorLayout.className = 'crop-editor';

  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';

  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;

  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'crop-preview-canvas';
  previewCanvas.width = 320;
  previewCanvas.height = 420;

  const previewInfo = document.createElement('p');
  previewInfo.className = 'field-group__hint';

  previewCol.append(previewTitle, previewCanvas, previewInfo);

  const formCol = document.createElement('div');
  formCol.className = 'crop-form-col';

  const unitGroup = document.createElement('div');
  unitGroup.className = 'field-group';
  const unitLabel = document.createElement('label');
  unitLabel.className = 'field-group__label';
  unitLabel.htmlFor = 'crop-unit';
  unitLabel.textContent = copy.unitLabel;
  const unitSelect = document.createElement('select');
  unitSelect.id = 'crop-unit';
  unitSelect.className = 'text-input';
  unitSelect.setAttribute('data-testid', 'crop-unit');
  [
    { v: 'percent', t: '百分比（%）' },
    { v: 'mm', t: '毫米（mm）' },
    { v: 'pt', t: '點（pt）' },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    unitSelect.append(o);
  });
  unitSelect.addEventListener('change', () => {
    unit = unitSelect.value as CropUnit;
    void drawCropPreview();
  });
  unitGroup.append(unitLabel, unitSelect);

  const edgesGrid = document.createElement('div');
  edgesGrid.className = 'form-grid-2';

  function createEdgeInput(
    id: string,
    labelText: string,
    initial: number,
    onChange: (n: number) => void,
  ): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'field-group';
    const l = document.createElement('label');
    l.className = 'field-group__label';
    l.htmlFor = id;
    l.textContent = labelText;
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.id = id;
    inp.className = 'text-input';
    inp.setAttribute('data-testid', id);
    inp.min = '0';
    inp.step = '1';
    inp.value = String(initial);
    inp.addEventListener('input', () => {
      onChange(Math.max(0, Number(inp.value) || 0));
      void drawCropPreview();
    });
    wrap.append(l, inp);
    return wrap;
  }

  edgesGrid.append(
    createEdgeInput('crop-top', '上方裁剪', topVal, (n) => {
      topVal = n;
    }),
    createEdgeInput('crop-bottom', '下方裁剪', bottomVal, (n) => {
      bottomVal = n;
    }),
    createEdgeInput('crop-left', '左側裁剪', leftVal, (n) => {
      leftVal = n;
    }),
    createEdgeInput('crop-right', '右側裁剪', rightVal, (n) => {
      rightVal = n;
    }),
  );

  const scopeGroup = document.createElement('div');
  scopeGroup.className = 'field-group';
  const scopeLabel = document.createElement('label');
  scopeLabel.className = 'field-group__label';
  scopeLabel.htmlFor = 'crop-scope';
  scopeLabel.textContent = copy.scopeLabel;
  const scopeSelect = document.createElement('select');
  scopeSelect.id = 'crop-scope';
  scopeSelect.className = 'text-input';
  [
    { v: 'all', t: '全部頁面' },
    { v: 'custom', t: '指定頁碼範圍' },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    scopeSelect.append(o);
  });

  const rangeWrap = document.createElement('div');
  rangeWrap.className = 'field-group';
  rangeWrap.hidden = true;
  const rangeInput = document.createElement('input');
  rangeInput.type = 'text';
  rangeInput.className = 'text-input';
  rangeInput.placeholder = '例如：1-2, 4';
  rangeInput.value = customRange;
  rangeInput.addEventListener('input', () => {
    customRange = rangeInput.value;
  });
  rangeWrap.append(rangeInput);

  scopeSelect.addEventListener('change', () => {
    scope = scopeSelect.value as 'all' | 'custom';
    rangeWrap.hidden = scope !== 'custom';
  });
  scopeGroup.append(scopeLabel, scopeSelect, rangeWrap);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'crop-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleCrop();
  });

  formCol.append(unitGroup, edgesGrid, scopeGroup, runBtn);
  editorLayout.append(previewCol, formCol);

  const thumbHeading = document.createElement('p');
  thumbHeading.className = 'field-group__label';
  thumbHeading.textContent = copy.thumbHeading;

  const gridContainer = document.createElement('div');
  gridContainer.className = 'thumb-grid-wrap';

  const grid = createPageThumbnailGrid(gridContainer, {
    targetWidth: 240,
    getSession: () => session ?? undefined,
    onSelect: (_item, idx) => {
      selectedIndex = idx;
      grid.updateDecorations();
      void drawCropPreview();
    },
    getDecoration: (item, idx) => ({
      label: `第 ${item.pageNumber} 頁`,
      badgeText: idx === selectedIndex ? '預覽中' : item.baseRotation ? `${item.baseRotation}°` : undefined,
      badgeVariant: idx === selectedIndex ? 'accent' : 'default',
      selected: idx === selectedIndex,
    }),
  });

  panel.append(toolbar, editorLayout, thumbHeading, gridContainer);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  let previewSeq = 0;

  async function drawCropPreview(): Promise<void> {
    const item = pages[selectedIndex];
    const ctx = previewCanvas.getContext('2d');
    if (!ctx || !item) return;

    const token = ++previewSeq;
    const blobUrl = item.blobUrl ?? (await grid.ensureThumbnail(item.uid));
    if (token !== previewSeq || !blobUrl) return;

    const img = new Image();
    img.onload = () => {
      if (token !== previewSeq) return;
      const maxW = 320;
      const maxH = 420;
      const ratio = Math.min(maxW / img.width, maxH / img.height);
      const dw = Math.max(1, Math.round(img.width * ratio));
      const dh = Math.max(1, Math.round(img.height * ratio));
      previewCanvas.width = dw;
      previewCanvas.height = dh;

      ctx.clearRect(0, 0, dw, dh);
      ctx.drawImage(img, 0, 0, dw, dh);

      const toFrac = (val: number, pagePt: number): number => {
        if (unit === 'percent') return Math.min(0.95, val / 100);
        if (unit === 'mm') return Math.min(0.95, (val * MM_TO_PT) / Math.max(1, pagePt));
        return Math.min(0.95, val / Math.max(1, pagePt));
      };

      const topPx = Math.round(toFrac(topVal, item.heightPt) * dh);
      const bottomPx = Math.round(toFrac(bottomVal, item.heightPt) * dh);
      const leftPx = Math.round(toFrac(leftVal, item.widthPt) * dw);
      const rightPx = Math.round(toFrac(rightVal, item.widthPt) * dw);

      const keepW = Math.max(0, dw - leftPx - rightPx);
      const keepH = Math.max(0, dh - topPx - bottomPx);

      ctx.fillStyle = 'rgba(191, 70, 54, 0.32)';
      ctx.fillRect(0, 0, dw, topPx);
      ctx.fillRect(0, dh - bottomPx, dw, bottomPx);
      ctx.fillRect(0, topPx, leftPx, keepH);
      ctx.fillRect(dw - rightPx, topPx, rightPx, keepH);

      if (keepW > 2 && keepH > 2) {
        ctx.strokeStyle = '#195d63';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(leftPx + 1, topPx + 1, keepW - 2, keepH - 2);
      }

      previewInfo.textContent = `目前預覽：第 ${item.pageNumber} 頁（原始視覺尺寸 ${Math.round(item.widthPt)} × ${Math.round(item.heightPt)} pt）`;
    };
    img.src = blobUrl;
  }

  async function loadFile(file: File): Promise<void> {
    if (isBusy) return;
    abortCtrl?.abort();
    abortCtrl = new AbortController();
    const signal = abortCtrl.signal;

    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    dropzone.setDisabled(true);
    shell.progress.setVisible(true);
    shell.progress.setProgress(25, `正在讀取「${file.name}」頁面資訊...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = await openPdfThumbnailSession(bytes, file.name, 'main', { signal });
      if (signal.aborted) {
        await opened.session.destroy();
        return;
      }

      const prevSession = session;
      revokePageThumbnails(pages);
      session = opened.session;
      pages = opened.items;
      selectedIndex = 0;
      fileName = file.name;
      fileBytes = bytes;
      if (prevSession) void prevSession.destroy();

      summary.textContent = `${fileName} · 共 ${pages.length} 頁`;
      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      grid.setItems(pages, { totalBytes: file.size });
      void drawCropPreview();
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
      runBtn.disabled = !fileBytes || pages.length === 0;
    }
  }

  async function handleCrop(): Promise<void> {
    if (isBusy || !fileBytes) return;
    shell.clearAlerts();

    let targetPages: 'all' | number[] = 'all';
    if (scope === 'custom') {
      try {
        targetPages = parsePageRange(customRange, pages.length);
      } catch (err) {
        const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
        shell.pushAlert({
          variant: 'error',
          title: appErr.title,
          message: appErr.message,
          suggestion: appErr.suggestion,
        });
        return;
      }
    }

    isBusy = true;
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(10, '正在背景套用裁剪邊界...');
    runBtn.disabled = true;

    try {
      const res = await runCropInWorker(
        { name: fileName, bytes: fileBytes },
        {
          top: topVal,
          right: rightVal,
          bottom: bottomVal,
          left: leftVal,
          unit,
          targetPages,
        },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_裁剪.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已完成 ${res.croppedCount} 頁的邊界裁剪（僅隱藏邊界外畫面，原始內容仍在檔案裡；檔案大小 ${formatFileSize(res.bytes.byteLength)}）。`,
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
      runBtn.disabled = !fileBytes || pages.length === 0;
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      abortCtrl?.abort();
      grid.destroy();
      revokePageThumbnails(pages);
      pages = [];
      if (session) {
        void session.destroy();
        session = null;
      }
      releaseResultPreviews();
      previewCanvas.width = 0;
      previewCanvas.height = 0;
      fileBytes = null;
    },
  };
}
