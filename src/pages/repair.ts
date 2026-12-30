import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import {
  classifyPdfError,
  formatFileSize,
  hasPdfHeader,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import { runRepairInWorker } from '../lib/qpdf-client';
import { PdfAppError } from '../types/pdf';

export function renderRepairPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.repair;
  const shell = createToolShell({
    icon: 'repair',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;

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
  summary.setAttribute('data-testid', 'repair-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  const hint = document.createElement('p');
  hint.className = 'field-group__hint';
  hint.textContent = copy.hint;

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'repair-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleRepair();
  });

  const actionBar = document.createElement('div');
  actionBar.className = 'tool-actions-bar';
  actionBar.append(runBtn);

  panel.append(toolbar, hint, actionBar);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  async function loadFile(file: File): Promise<void> {
    if (isBusy) return;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!hasPdfHeader(bytes)) {
      shell.pushAlert({
        variant: 'error',
        title: UI_COPY.errors.notAPdf.title,
        message: UI_COPY.errors.notAPdf.message(file.name),
        suggestion: UI_COPY.errors.notAPdf.suggestion,
      });
      return;
    }

    fileName = file.name;
    fileBytes = bytes;
    summary.textContent = `${fileName} · ${formatFileSize(file.size)}`;
    dropzone.element.classList.add('dropzone--compact');
    panel.hidden = false;
    shell.setActiveStep(1);
  }

  async function handleRepair(): Promise<void> {
    if (isBusy || !fileBytes) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在啟動 QPDF 修復引擎...');
    runBtn.disabled = true;

    try {
      const res = await runRepairInWorker(
        { name: fileName, bytes: fileBytes },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_已修復.pdf`);
      const statusDetail = res.hadWarnings
        ? `已修復檔案中的結構異常並重建交叉參照表，驗證可正常讀取共 ${res.pageCount} 頁（${formatFileSize(res.bytes.byteLength)}）。`
        : `已完成檔案結構重建與完整性驗證，共 ${res.pageCount} 頁可正常開啟（${formatFileSize(res.bytes.byteLength)}）。`;

      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: statusDetail,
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
      releaseResultPreviews();
      fileBytes = null;
    },
  };
}
