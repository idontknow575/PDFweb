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
import { runEncryptInWorker } from '../lib/qpdf-client';
import { PdfAppError } from '../types/pdf';

export function renderProtectPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.protect;
  const shell = createToolShell({
    icon: 'lock',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  const privacyNote = createAlertBanner({
    variant: 'info',
    title: copy.notice.title,
    message: copy.notice.message,
  });
  privacyNote.setAttribute('data-testid', 'protect-notice');
  shell.workspace.append(privacyNote);

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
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
  summary.setAttribute('data-testid', 'protect-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  // 開啟密碼與確認密碼
  const formStack = document.createElement('div');
  formStack.className = 'form-stack';

  const pwdGroup = document.createElement('div');
  pwdGroup.className = 'field-group';
  const pwdLabel = document.createElement('label');
  pwdLabel.className = 'field-group__label';
  pwdLabel.htmlFor = 'protect-password';
  pwdLabel.textContent = copy.passwordLabel;

  const pwdRow = document.createElement('div');
  pwdRow.className = 'password-row';

  const pwdInput = document.createElement('input');
  pwdInput.type = 'password';
  pwdInput.id = 'protect-password';
  pwdInput.className = 'text-input';
  pwdInput.autocomplete = 'new-password';
  pwdInput.placeholder = copy.passwordPlaceholder;
  pwdInput.setAttribute('data-testid', 'protect-password');

  const togglePwdBtn = document.createElement('button');
  togglePwdBtn.type = 'button';
  togglePwdBtn.className = 'btn btn--secondary btn--sm';
  togglePwdBtn.textContent = UI_COPY.common.showPassword;
  togglePwdBtn.addEventListener('click', () => {
    const show = pwdInput.type === 'password';
    pwdInput.type = show ? 'text' : 'password';
    confirmInput.type = show ? 'text' : 'password';
    ownerInput.type = show ? 'text' : 'password';
    togglePwdBtn.textContent = show ? UI_COPY.common.hidePassword : UI_COPY.common.showPassword;
  });
  pwdRow.append(pwdInput, togglePwdBtn);
  pwdGroup.append(pwdLabel, pwdRow);

  const confirmGroup = document.createElement('div');
  confirmGroup.className = 'field-group';
  const confirmLabel = document.createElement('label');
  confirmLabel.className = 'field-group__label';
  confirmLabel.htmlFor = 'protect-confirm';
  confirmLabel.textContent = copy.confirmLabel;
  const confirmInput = document.createElement('input');
  confirmInput.type = 'password';
  confirmInput.id = 'protect-confirm';
  confirmInput.className = 'text-input';
  confirmInput.autocomplete = 'new-password';
  confirmInput.placeholder = copy.confirmPlaceholder;
  confirmInput.setAttribute('data-testid', 'protect-confirm');
  confirmGroup.append(confirmLabel, confirmInput);

  // 進階權限收進折疊區塊 <details>
  const advancedDetails = document.createElement('details');
  advancedDetails.className = 'verify-details';
  advancedDetails.setAttribute('data-testid', 'protect-advanced');

  const advSummary = document.createElement('summary');
  advSummary.className = 'verify-details__summary';
  advSummary.textContent = copy.advancedSummary;

  const advBody = document.createElement('div');
  advBody.className = 'verify-details__body';

  const ownerGroup = document.createElement('div');
  ownerGroup.className = 'field-group';
  const ownerLabel = document.createElement('label');
  ownerLabel.className = 'field-group__label';
  ownerLabel.htmlFor = 'protect-owner';
  ownerLabel.textContent = copy.ownerLabel;
  const ownerInput = document.createElement('input');
  ownerInput.type = 'password';
  ownerInput.id = 'protect-owner';
  ownerInput.className = 'text-input';
  ownerInput.autocomplete = 'new-password';
  ownerInput.placeholder = copy.ownerPlaceholder;
  ownerGroup.append(ownerLabel, ownerInput);

  const permList = document.createElement('div');
  permList.className = 'form-stack';

  const makeCheck = (id: string, text: string, defaultChecked: boolean) => {
    const label = document.createElement('label');
    label.className = 'checkbox-row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    input.checked = defaultChecked;
    const span = document.createElement('span');
    span.textContent = text;
    label.append(input, span);
    return { label, input };
  };

  const allowPrint = makeCheck('perm-print', copy.allowPrint, true);
  const allowCopy = makeCheck('perm-copy', copy.allowCopy, true);
  const allowModify = makeCheck('perm-modify', copy.allowModify, false);

  permList.append(allowPrint.label, allowCopy.label, allowModify.label);
  advBody.append(ownerGroup, permList);
  advancedDetails.append(advSummary, advBody);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'protect-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleEncrypt();
  });

  formStack.append(pwdGroup, confirmGroup, advancedDetails, runBtn);
  panel.append(toolbar, formStack);
  shell.workspace.append(dropzone.element, panel);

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
    pwdInput.focus();
  }

  async function handleEncrypt(): Promise<void> {
    if (isBusy || !fileBytes) return;
    shell.clearAlerts();

    const userPassword = pwdInput.value;
    const confirmPassword = confirmInput.value;

    if (!userPassword) {
      shell.pushAlert({
        variant: 'error',
        title: copy.emptyPwdTitle,
        message: copy.emptyPwdMessage,
        suggestion: copy.emptyPwdSuggestion,
      });
      return;
    }

    if (userPassword !== confirmPassword) {
      shell.pushAlert({
        variant: 'error',
        title: copy.mismatchTitle,
        message: copy.mismatchMessage,
        suggestion: copy.mismatchSuggestion,
      });
      return;
    }

    isBusy = true;
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在啟動 QPDF 加密引擎...');
    runBtn.disabled = true;

    try {
      const res = await runEncryptInWorker(
        { name: fileName, bytes: fileBytes },
        {
          userPassword,
          ownerPassword: ownerInput.value || undefined,
          allowPrint: allowPrint.input.checked,
          allowCopy: allowCopy.input.checked,
          allowModify: allowModify.input.checked,
        },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      // 加密完成後清空輸入框中的密碼字串
      pwdInput.value = '';
      confirmInput.value = '';
      ownerInput.value = '';

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_已加密.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount || 1,
        summaryText: `已完成 AES-256 加密（${formatFileSize(res.bytes.byteLength)}）。開啟此檔案時必須輸入您剛設定的密碼。`,
        onReset: () => {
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
      if (appErr.code !== 'EMPTY_INPUT') {
        pwdInput.value = '';
        confirmInput.value = '';
        ownerInput.value = '';
      }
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
      confirmInput.value = '';
      ownerInput.value = '';
      fileBytes = null;
    },
  };
}
