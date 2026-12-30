import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { expandPageNumberTemplate } from '../lib/date-format';
import type { PageNumberPosition } from '../lib/page-ops';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import {
  inspectPdfForPreview,
  renderPreviewStrip,
  type PageThumbnailItem,
} from '../lib/pdfjs';
import { runPageNumbersInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

const FORMAT_PRESETS = [
  { label: '第 1 / 10 頁（繁體中文）', value: '第 {n} / {total} 頁' },
  { label: '第 1 頁（繁體中文）', value: '第 {n} 頁' },
  { label: '第 1 / 10 頁 · 民國年日期', value: '第 {n} / {total} 頁 · {roc_date}' },
  { label: '1 / 10 · 西元日期', value: '{n} / {total} · {date}' },
  { label: '1 / 10', value: '{n} / {total}' },
  { label: '1（純數字）', value: '{n}' },
  { label: '- 1 -', value: '- {n} -' },
];

const POSITION_OPTIONS: Array<{ value: PageNumberPosition; label: string }> = [
  { value: 'bottom-center', label: '頁尾置中' },
  { value: 'bottom-right', label: '頁尾靠右' },
  { value: 'bottom-left', label: '頁尾靠左' },
  { value: 'top-center', label: '頁首置中' },
  { value: 'top-right', label: '頁首靠右' },
  { value: 'top-left', label: '頁首靠左' },
];

export function renderPageNumbersPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.pageNumbers;
  const shell = createToolShell({
    icon: 'hash',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let pageCount = 0;
  let firstPageBlobUrl: string | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;

  let position: PageNumberPosition = 'bottom-center';
  let format = '第 {n} / {total} 頁';
  let startNumber = 1;
  let fromPage = 1;
  let fontSize = 11;
  let marginPt = 28;
  let colorHex = '#2c3640';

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
  summary.setAttribute('data-testid', 'pagenum-summary');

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

  // 左欄：頁碼位置即時預覽畫布
  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';

  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;

  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'crop-preview-canvas';
  previewCanvas.width = 300;
  previewCanvas.height = 400;

  const previewNote = document.createElement('p');
  previewNote.className = 'field-group__hint';

  previewCol.append(previewTitle, previewCanvas, previewNote);

  // 右欄：設定表單
  const formCol = document.createElement('div');
  formCol.className = 'crop-form-col';

  // 位置
  const posGroup = document.createElement('div');
  posGroup.className = 'field-group';
  const posLabel = document.createElement('label');
  posLabel.className = 'field-group__label';
  posLabel.htmlFor = 'pagenum-position';
  posLabel.textContent = copy.positionLabel;
  const posSelect = document.createElement('select');
  posSelect.id = 'pagenum-position';
  posSelect.className = 'text-input';
  posSelect.setAttribute('data-testid', 'pagenum-position');
  for (const opt of POSITION_OPTIONS) {
    const o = document.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    posSelect.append(o);
  }
  posSelect.addEventListener('change', () => {
    position = posSelect.value as PageNumberPosition;
    drawPreview();
  });
  posGroup.append(posLabel, posSelect);

  // 格式預設 + 自訂
  const presetGroup = document.createElement('div');
  presetGroup.className = 'field-group';
  const presetLabel = document.createElement('label');
  presetLabel.className = 'field-group__label';
  presetLabel.htmlFor = 'pagenum-preset';
  presetLabel.textContent = copy.presetLabel;
  const presetSelect = document.createElement('select');
  presetSelect.id = 'pagenum-preset';
  presetSelect.className = 'text-input';
  for (const p of FORMAT_PRESETS) {
    const o = document.createElement('option');
    o.value = p.value;
    o.textContent = p.label;
    presetSelect.append(o);
  }
  presetGroup.append(presetLabel, presetSelect);

  const fmtGroup = document.createElement('div');
  fmtGroup.className = 'field-group';
  const fmtLabel = document.createElement('label');
  fmtLabel.className = 'field-group__label';
  fmtLabel.htmlFor = 'pagenum-format';
  fmtLabel.textContent = copy.templateLabel;
  const fmtInput = document.createElement('input');
  fmtInput.type = 'text';
  fmtInput.id = 'pagenum-format';
  fmtInput.className = 'text-input';
  fmtInput.setAttribute('data-testid', 'pagenum-format');
  fmtInput.value = format;
  fmtInput.addEventListener('input', () => {
    format = fmtInput.value;
    drawPreview();
  });
  presetSelect.addEventListener('change', () => {
    format = presetSelect.value;
    fmtInput.value = format;
    drawPreview();
  });
  fmtGroup.append(fmtLabel, fmtInput);

  const numGrid = document.createElement('div');
  numGrid.className = 'form-grid-2';

  const startWrap = document.createElement('div');
  startWrap.className = 'field-group';
  const startLabel = document.createElement('label');
  startLabel.className = 'field-group__label';
  startLabel.htmlFor = 'pagenum-start';
  startLabel.textContent = copy.startNumberLabel;
  const startInput = document.createElement('input');
  startInput.type = 'number';
  startInput.id = 'pagenum-start';
  startInput.className = 'text-input';
  startInput.min = '1';
  startInput.setAttribute('data-testid', 'pagenum-start');
  startInput.value = '1';
  startInput.addEventListener('input', () => {
    const raw = startInput.value.trim();
    startNumber = raw === '' ? NaN : Number(raw);
    drawPreview();
  });
  startWrap.append(startLabel, startInput);

  const fromWrap = document.createElement('div');
  fromWrap.className = 'field-group';
  const fromLabel = document.createElement('label');
  fromLabel.className = 'field-group__label';
  fromLabel.htmlFor = 'pagenum-from';
  fromLabel.textContent = copy.fromPageLabel;
  const fromInput = document.createElement('input');
  fromInput.type = 'number';
  fromInput.id = 'pagenum-from';
  fromInput.className = 'text-input';
  fromInput.setAttribute('data-testid', 'pagenum-from');
  fromInput.min = '1';
  fromInput.value = '1';
  fromInput.addEventListener('input', () => {
    const raw = fromInput.value.trim();
    fromPage = raw === '' ? NaN : Number(raw);
    drawPreview();
  });
  fromWrap.append(fromLabel, fromInput);

  const sizeWrap = document.createElement('div');
  sizeWrap.className = 'field-group';
  const sizeLabel = document.createElement('label');
  sizeLabel.className = 'field-group__label';
  sizeLabel.htmlFor = 'pagenum-size';
  sizeLabel.textContent = copy.fontSizeLabel;
  const sizeInput = document.createElement('input');
  sizeInput.type = 'number';
  sizeInput.id = 'pagenum-size';
  sizeInput.className = 'text-input';
  sizeInput.min = '6';
  sizeInput.max = '48';
  sizeInput.value = '11';
  sizeInput.addEventListener('input', () => {
    fontSize = Math.max(6, Math.min(48, Number(sizeInput.value) || 11));
    drawPreview();
  });
  sizeWrap.append(sizeLabel, sizeInput);

  const colorWrap = document.createElement('div');
  colorWrap.className = 'field-group';
  const colorLabel = document.createElement('label');
  colorLabel.className = 'field-group__label';
  colorLabel.htmlFor = 'pagenum-color';
  colorLabel.textContent = copy.colorLabel;
  const colorInput = document.createElement('input');
  colorInput.type = 'color';
  colorInput.id = 'pagenum-color';
  colorInput.className = 'color-input';
  colorInput.value = colorHex;
  colorInput.addEventListener('input', () => {
    colorHex = colorInput.value;
    drawPreview();
  });
  colorWrap.append(colorLabel, colorInput);

  numGrid.append(startWrap, fromWrap, sizeWrap, colorWrap);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'pagenum-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleApply();
  });

  formCol.append(posGroup, presetGroup, fmtGroup, numGrid, runBtn);
  editorLayout.append(previewCol, formCol);
  panel.append(toolbar, editorLayout);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function releaseFirstPageBlob(): void {
    if (firstPageBlobUrl) {
      URL.revokeObjectURL(firstPageBlobUrl);
      firstPageBlobUrl = null;
    }
  }

  function drawPreview(): void {
    const ctx = previewCanvas.getContext('2d');
    if (!ctx || !firstPageBlobUrl) return;

    const safeFrom = Number.isFinite(fromPage) ? Math.max(1, Math.min(pageCount, Math.floor(fromPage))) : 1;
    const safeStart = Number.isFinite(startNumber) ? Math.max(1, Math.floor(startNumber)) : 1;
    const numberedTotal = Math.max(1, pageCount - safeFrom + 1);
    const totalDisplay = safeStart + numberedTotal - 1;
    const sample = expandPageNumberTemplate(format || '{n}', safeStart, totalDisplay);

    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(300 / img.width, 400 / img.height);
      const dw = Math.max(1, Math.round(img.width * ratio));
      const dh = Math.max(1, Math.round(img.height * ratio));
      previewCanvas.width = dw;
      previewCanvas.height = dh;

      ctx.clearRect(0, 0, dw, dh);
      ctx.drawImage(img, 0, 0, dw, dh);

      const scaledFont = Math.max(10, Math.round(fontSize * 0.95));
      ctx.font = `600 ${scaledFont}px "Noto Sans TC", sans-serif`;
      ctx.fillStyle = colorHex;
      ctx.textBaseline = 'middle';

      const pad = 16;
      let tx = dw / 2;
      if (position.endsWith('left')) {
        ctx.textAlign = 'left';
        tx = pad;
      } else if (position.endsWith('right')) {
        ctx.textAlign = 'right';
        tx = dw - pad;
      } else {
        ctx.textAlign = 'center';
      }

      const ty = position.startsWith('top') ? pad + scaledFont / 2 : dh - pad - scaledFont / 2;
      ctx.fillText(sample, tx, ty);

      previewNote.textContent = `首頁範例文字：「${sample}」（共 ${pageCount} 頁，將標示 ${numberedTotal} 頁）`;
    };
    img.src = firstPageBlobUrl;
  }

  async function loadFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    dropzone.setDisabled(true);
    shell.progress.setVisible(true);
    shell.progress.setProgress(20, `正在讀取「${file.name}」...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfForPreview(bytes, file.name);
      releaseFirstPageBlob();

      fileName = file.name;
      fileBytes = bytes;
      pageCount = info.pageCount;
      firstPageBlobUrl = info.previewBlobUrl;
      fromInput.max = String(pageCount);

      summary.textContent = `${fileName} · 共 ${pageCount} 頁 · ${formatFileSize(file.size)}`;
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
      dropzone.setDisabled(false);
      shell.progress.setVisible(false);
      runBtn.disabled = !fileBytes;
    }
  }

  async function handleApply(): Promise<void> {
    if (isBusy || !fileBytes) return;

    const rawStartStr = startInput.value.trim();
    const parsedStart = rawStartStr === '' ? NaN : Number(rawStartStr);
    if (!Number.isFinite(parsedStart) || Math.floor(parsedStart) < 1) {
      shell.clearAlerts();
      shell.pushAlert({
        variant: 'error',
        title: '起始編號格式不正確',
        message: '起始編號必須為 1 以上的正整數（不可為 0 或負數）。',
        suggestion: '請輸入 1 或其他正整數作為起始頁碼。',
      });
      return;
    }

    const rawFromStr = fromInput.value.trim();
    const parsedFrom = rawFromStr === '' ? NaN : Number(rawFromStr);
    if (!Number.isFinite(parsedFrom) || Math.floor(parsedFrom) < 1) {
      shell.clearAlerts();
      shell.pushAlert({
        variant: 'error',
        title: '起始套用頁數格式不正確',
        message: '「從第幾頁開始標示」必須為 1 以上的正整數。',
        suggestion: `請輸入 1 至 ${pageCount} 之間的頁碼。`,
      });
      return;
    }
    if (Math.floor(parsedFrom) > pageCount) {
      shell.clearAlerts();
      shell.pushAlert({
        variant: 'error',
        title: '起始套用頁數超出總頁數',
        message: `您設定從第 ${Math.floor(parsedFrom)} 頁開始標示，但這份檔案只有 ${pageCount} 頁。`,
        suggestion: `請輸入 1 至 ${pageCount} 之間的數字。`,
      });
      return;
    }

    startNumber = Math.floor(parsedStart);
    fromPage = Math.floor(parsedFrom);

    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在背景寫入頁碼...');
    runBtn.disabled = true;

    try {
      const res = await runPageNumbersInWorker(
        { name: fileName, bytes: fileBytes },
        {
          position,
          format,
          startNumber,
          fromPage,
          fontSize,
          marginPt,
          colorHex,
        },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_頁碼.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已為 ${res.numberedCount} 頁寫入頁碼（共 ${res.pageCount} 頁，${formatFileSize(res.bytes.byteLength)}）。`,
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
      runBtn.disabled = !fileBytes;
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      releaseFirstPageBlob();
      releaseResultPreviews();
      previewCanvas.width = 0;
      previewCanvas.height = 0;
      fileBytes = null;
    },
  };
}
