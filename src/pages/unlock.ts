import { createAlertBanner } from '../components/alert-banner';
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
import { runUnlockInWorker } from '../lib/qpdf-client';
import { PdfAppError } from '../types/pdf';

export function renderUnlockPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.unlock;
  const shell = createToolShell({
    icon: 'unlock',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  const note = createAlertBanner({
    variant: 'info',
    title: copy.notice.title,
    message: copy.notice.message,
  });
  shell.workspace.append(note);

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
  summary.setAttribute('data-testid', 'unlock-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  const formStack = document.createElement('div');
  formStack.className = 'form-stack';

  const pwdGroup = document.createElement('div');
  pwdGroup.className = 'field-group';
  const pwdLabel = document.createElement('label');
  pwdLabel.className = 'field-group__label';
  pwdLabel.htmlFor = 'unlock-password';
  pwdLabel.textContent = copy.passwordLabel;

  const pwdRow = document.createElement('div');
  pwdRow.className = 'password-row';

  const pwdInput = document.createElement('input');
  pwdInput.type = 'password';
  pwdInput.id = 'unlock-password';
  pwdInput.className = 'text-input';
  pwdInput.placeholder = copy.passwordPlaceholder;
  pwdInput.setAttribute('data-testid', 'unlock-password');
  pwdInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void handleUnlock();
  });

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'btn btn--secondary btn--sm';
  toggleBtn.textContent = UI_COPY.common.showPassword;
  toggleBtn.addEventListener('click', () => {
    const show = pwdInput.type === 'password';
    pwdInput.type = show ? 'text' : 'password';
    toggleBtn.textContent = show ? UI_COPY.common.hidePassword : UI_COPY.common.showPassword;
  });

  pwdRow.append(pwdInput, toggleBtn);
  pwdGroup.append(pwdLabel, pwdRow);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'unlock-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleUnlock();
  });

  formStack.append(pwdGroup, runBtn);
  panel.append(toolbar, formStack);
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
    pwdInput.value = '';
    summary.textContent = `${fileName} · ${formatFileSize(file.size)}`;
    dropzone.element.classList.add('dropzone--compact');
    panel.hidden = false;
    shell.setActiveStep(1);
    pwdInput.focus();
  }

  async function handleUnlock(): Promise<void> {
    if (isBusy || !fileBytes) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在啟動 QPDF 解鎖引擎...');
    runBtn.disabled = true;

    try {
      const res = await runUnlockInWorker(
        { name: fileName, bytes: fileBytes },
        pwdInput.value,
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      pwdInput.value = '';
      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_已解鎖.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已成功移除密碼保護，輸出為一般無密碼 PDF（共 ${res.pageCount} 頁，${formatFileSize(res.bytes.byteLength)}）。`,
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
      pwdInput.value = '';
      releaseResultPreviews();
      fileBytes = null;
    },
  };
}
