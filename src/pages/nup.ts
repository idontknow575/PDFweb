import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import {
  openPdfThumbnailSession,
  type PdfThumbnailSession,
} from '../components/page-thumbnail-grid';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import {
  computeNupSlots,
  resolveNupSheetDimensions,
  type NupMargin,
  type NupOrientation,
  type NupPaperSize,
  type NupPerSheet,
} from '../lib/stage5b-ops';
import { runNupPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

export function renderNupPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.nup;
  const shell = createToolShell({
    icon: 'nup',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let sourcePageCount = 0;
  let firstPagePortrait = true;
  let session: PdfThumbnailSession | null = null;
  const previewImgs: Array<{ img: HTMLImageElement; blobUrl: string }> = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;

  let perSheet: NupPerSheet = 2;
  let paperSize: NupPaperSize = 'a4';
  let orientation: NupOrientation = 'auto';
  let margin: NupMargin = 'small';
  let drawBorder = true;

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
  summary.setAttribute('data-testid', 'nup-summary');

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

  // 左欄：第 1 張拼版預覽畫布
  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';
  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;
  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'crop-preview-canvas';
  previewCanvas.width = 340;
  previewCanvas.height = 240;
  previewCanvas.setAttribute('data-testid', 'nup-preview-canvas');
  const previewMeta = document.createElement('p');
  previewMeta.className = 'field-group__hint';
  previewMeta.setAttribute('data-testid', 'nup-preview-meta');
  previewCol.append(previewTitle, previewCanvas, previewMeta);

  // 右欄：拼版設定
  const formCol = document.createElement('div');
  formCol.className = 'crop-form-col';

  // 格數（2 合 1 / 4 合 1）
  const perGroup = document.createElement('div');
  perGroup.className = 'field-group';
  const perLabel = document.createElement('span');
  perLabel.className = 'field-group__label';
  perLabel.textContent = copy.perSheetLabel;
  const perSeg = document.createElement('div');
  perSeg.className = 'segmented-group';

  const per2Btn = document.createElement('button');
  per2Btn.type = 'button';
  per2Btn.className = 'segmented-btn segmented-btn--active';
  per2Btn.setAttribute('data-testid', 'nup-per-2');
  per2Btn.textContent = copy.per2Btn;

  const per4Btn = document.createElement('button');
  per4Btn.type = 'button';
  per4Btn.className = 'segmented-btn';
  per4Btn.setAttribute('data-testid', 'nup-per-4');
  per4Btn.textContent = copy.per4Btn;

  per2Btn.addEventListener('click', () => {
    perSheet = 2;
    per2Btn.classList.add('segmented-btn--active');
    per4Btn.classList.remove('segmented-btn--active');
    drawPreview();
  });
  per4Btn.addEventListener('click', () => {
    perSheet = 4;
    per4Btn.classList.add('segmented-btn--active');
    per2Btn.classList.remove('segmented-btn--active');
    drawPreview();
  });
  perSeg.append(per2Btn, per4Btn);
  perGroup.append(perLabel, perSeg);

  // 紙張、方向與邊距
  const gridRow = document.createElement('div');
  gridRow.className = 'form-grid-3';

  const paperWrap = document.createElement('label');
  paperWrap.className = 'field-group';
  const paperTxt = document.createElement('span');
  paperTxt.className = 'field-group__label';
  paperTxt.textContent = copy.paperSizeLabel;
  const paperSelect = document.createElement('select');
  paperSelect.className = 'text-input';
  paperSelect.setAttribute('data-testid', 'nup-paper');
  [
    { v: 'a4', t: 'A4（預設）' },
    { v: 'letter', t: 'Letter' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    paperSelect.append(opt);
  });
  paperSelect.addEventListener('change', () => {
    paperSize = paperSelect.value as NupPaperSize;
    drawPreview();
  });
  paperWrap.append(paperTxt, paperSelect);

  const orientWrap = document.createElement('label');
  orientWrap.className = 'field-group';
  const orientTxt = document.createElement('span');
  orientTxt.className = 'field-group__label';
  orientTxt.textContent = copy.orientationLabel;
  const orientSelect = document.createElement('select');
  orientSelect.className = 'text-input';
  orientSelect.setAttribute('data-testid', 'nup-orientation');
  [
    { v: 'auto', t: '自動（預設）' },
    { v: 'portrait', t: '直向' },
    { v: 'landscape', t: '橫向' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    orientSelect.append(opt);
  });
  orientSelect.addEventListener('change', () => {
    orientation = orientSelect.value as NupOrientation;
    drawPreview();
  });
  orientWrap.append(orientTxt, orientSelect);

  const marginWrap = document.createElement('label');
  marginWrap.className = 'field-group';
  const marginTxt = document.createElement('span');
  marginTxt.className = 'field-group__label';
  marginTxt.textContent = copy.marginLabel;
  const marginSelect = document.createElement('select');
  marginSelect.className = 'text-input';
  marginSelect.setAttribute('data-testid', 'nup-margin');
  [
    { v: 'none', t: '無' },
    { v: 'small', t: '小（預設）' },
    { v: 'medium', t: '中' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    if (o.v === 'small') opt.selected = true;
    marginSelect.append(opt);
  });
  marginSelect.addEventListener('change', () => {
    margin = marginSelect.value as NupMargin;
    drawPreview();
  });
  marginWrap.append(marginTxt, marginSelect);

  gridRow.append(paperWrap, orientWrap, marginWrap);

  // 細灰邊框勾選（預設勾選）
  const borderLabel = document.createElement('label');
  borderLabel.className = 'checkbox-row';
  const borderCheck = document.createElement('input');
  borderCheck.type = 'checkbox';
  borderCheck.checked = true;
  borderCheck.setAttribute('data-testid', 'nup-border');
  borderCheck.addEventListener('change', () => {
    drawBorder = borderCheck.checked;
    drawPreview();
  });
  borderLabel.append(borderCheck, document.createTextNode(copy.borderCheckLabel));

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'nup-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleApply();
  });

  formCol.append(perGroup, gridRow, borderLabel, runBtn);
  editorLayout.append(previewCol, formCol);
  panel.append(toolbar, editorLayout);
  shell.workspace.append(dropzone.element, panel);

  function releaseSourcePreviews(): void {
    for (const p of previewImgs) URL.revokeObjectURL(p.blobUrl);
    previewImgs.length = 0;
  }

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function drawPreview(): void {
    const ctx = previewCanvas.getContext('2d');
    if (!ctx || sourcePageCount === 0) return;

    const sheet = resolveNupSheetDimensions(paperSize, orientation, perSheet, firstPagePortrait);
    const slots = computeNupSlots(sheet.width, sheet.height, perSheet, margin);
    const scale = Math.min(340 / sheet.width, 340 / sheet.height);
    const cw = Math.max(1, Math.round(sheet.width * scale));
    const ch = Math.max(1, Math.round(sheet.height * scale));
    previewCanvas.width = cw;
    previewCanvas.height = ch;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      const sx = slot.x * scale;
      // PDF 底邊 Y 轉換回 Canvas 頂邊 Y
      const sy = (sheet.height - slot.y - slot.height) * scale;
      const sw = slot.width * scale;
      const sh = slot.height * scale;

      const src = previewImgs[i];
      if (src) {
        const fit = Math.min(sw / Math.max(1, src.img.width), sh / Math.max(1, src.img.height));
        const dw = src.img.width * fit;
        const dh = src.img.height * fit;
        ctx.drawImage(src.img, sx + (sw - dw) / 2, sy + (sh - dh) / 2, dw, dh);
        if (drawBorder) {
          ctx.strokeStyle = '#9aa3ad';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx, sy, sw, sh);
        }
      }
    }

    const totalSheets = Math.ceil(sourcePageCount / perSheet);
    previewMeta.textContent = `${paperSize.toUpperCase()} ${sheet.isLandscape ? '橫向' : '直向'} · ${sourcePageCount} 頁將排成 ${totalSheets} 張`;
  }

  async function loadFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    shell.progress.setVisible(true);
    shell.progress.setProgress(20, `正在讀取「${file.name}」...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = await openPdfThumbnailSession(bytes, file.name, 'nup-src');

      if (session) void session.destroy();
      session = opened.session;
      releaseSourcePreviews();

      fileName = file.name;
      fileBytes = bytes;
      sourcePageCount = opened.items.length;
      firstPagePortrait =
        opened.items[0] ? opened.items[0].heightPt >= opened.items[0].widthPt : true;

      // 僅渲染前 4 頁供第 1 張拼版預覽使用
      const previewLimit = Math.min(4, sourcePageCount);
      for (let p = 1; p <= previewLimit; p += 1) {
        const blobUrl = await session.renderPage(p, 260).promise;
        if (!blobUrl) continue;
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = blobUrl;
        });
        if (img) {
          previewImgs.push({ img, blobUrl });
        } else {
          URL.revokeObjectURL(blobUrl);
        }
      }

      summary.textContent = `${fileName} · 共 ${sourcePageCount} 頁（${formatFileSize(file.size)}）`;
      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      drawPreview();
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
      shell.progress.setVisible(false);
    }
  }

  async function handleApply(): Promise<void> {
    if (isBusy || !fileBytes) return;
    isBusy = true;
    runBtn.disabled = true;
    shell.clearAlerts();
    releaseResultPreviews();

    try {
      shell.setActiveStep(2);
      shell.progress.setVisible(true);
      shell.progress.setProgress(10, '正在背景執行省紙拼版...');

      const res = await runNupPdfInWorker(
        { name: fileName, bytes: fileBytes },
        { perSheet, paperSize, orientation, margin, drawBorder },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      shell.progress.setProgress(96, '正在產生結果預覽...');
      resultPreviews = await renderPreviewStrip(res.bytes, 6, 140);

      const base = fileName.replace(/\.pdf$/i, '');
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: sanitizeOutputFilename(`${base}_${perSheet}合1省紙排版.pdf`),
        pageCount: res.outputSheetCount,
        summaryText: `已將 ${res.sourcePageCount} 頁以 ${perSheet} 合 1 拼版為 ${res.outputSheetCount} 張（${paperSize.toUpperCase()}，${formatFileSize(res.bytes.byteLength)}）`,
        previews: resultPreviews,
        onReset: () => {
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
      runBtn.disabled = !fileBytes;
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      releaseSourcePreviews();
      releaseResultPreviews();
      if (session) {
        void session.destroy();
        session = null;
      }
      previewCanvas.width = 0;
      previewCanvas.height = 0;
      fileBytes = null;
    },
  };
}
