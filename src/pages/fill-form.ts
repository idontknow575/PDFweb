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
import type { FormFieldDescriptor, FormFieldUpdate } from '../lib/stage2-ops';
import { runFillFormInWorker, runInspectFormInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

export function renderFillFormPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.fillForm;
  const shell = createToolShell({
    icon: 'form',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let totalPages = 0;
  let currentPage = 1;
  let currentPageBlobUrl: string | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let fields: FormFieldDescriptor[] = [];
  const fieldValues = new Map<string, FormFieldUpdate>();
  let flatten = false;
  let isBusy = false;
  let previewSeq = 0;

  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      if (files[0]) void loadFormFile(files[0]);
    },
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'form-summary');

  const pager = document.createElement('div');
  pager.className = 'merge-toolbar__actions';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'btn btn--secondary btn--sm';
  prevBtn.textContent = UI_COPY.common.prevPage;
  prevBtn.addEventListener('click', () => {
    if (currentPage > 1) void goToPage(currentPage - 1);
  });

  const pageChip = document.createElement('span');
  pageChip.className = 'meta-chip';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'btn btn--secondary btn--sm';
  nextBtn.textContent = UI_COPY.common.nextPage;
  nextBtn.addEventListener('click', () => {
    if (currentPage < totalPages) void goToPage(currentPage + 1);
  });

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  pager.append(prevBtn, pageChip, nextBtn, changeBtn);
  toolbar.append(summary, pager);

  // 左側欄位清單 + 右側頁面預覽
  const layout = document.createElement('div');
  layout.className = 'form-editor-layout';

  const fieldsCol = document.createElement('div');
  fieldsCol.className = 'form-fields-col';

  const fieldsListEl = document.createElement('div');
  fieldsListEl.className = 'form-fields-list';
  fieldsListEl.setAttribute('data-testid', 'form-fields-list');

  const flattenBox = document.createElement('div');
  flattenBox.className = 'flatten-box';

  const flattenLabel = document.createElement('label');
  flattenLabel.className = 'checkbox-row';
  const flattenCheck = document.createElement('input');
  flattenCheck.type = 'checkbox';
  flattenCheck.setAttribute('data-testid', 'form-flatten-checkbox');
  flattenCheck.addEventListener('change', () => {
    flatten = flattenCheck.checked;
  });
  const flattenText = document.createElement('span');
  flattenText.textContent = copy.flattenLabel;
  flattenLabel.append(flattenCheck, flattenText);

  const flattenNote = document.createElement('p');
  flattenNote.className = 'field-group__hint';
  flattenNote.textContent = copy.flattenHint;
  flattenBox.append(flattenLabel, flattenNote);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'form-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleSaveForm();
  });

  fieldsCol.append(fieldsListEl, flattenBox, runBtn);

  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';
  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;
  const previewImg = document.createElement('img');
  previewImg.className = 'form-preview-img';
  previewImg.alt = '表單頁面預覽';
  previewCol.append(previewTitle, previewImg);

  layout.append(fieldsCol, previewCol);
  panel.append(toolbar, layout);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function renderFieldsList(): void {
    fieldsListEl.replaceChildren();
    fieldValues.clear();

    const editableCount = fields.filter((f) => !f.readOnly).length;
    runBtn.disabled = isBusy || !fileBytes || fields.length === 0;

    fields.forEach((field, idx) => {
      const card = document.createElement('div');
      card.className = 'form-field-card';
      card.setAttribute('data-testid', `form-field-${idx}`);

      const headerRow = document.createElement('div');
      headerRow.className = 'form-field-card__head';

      const labelEl = document.createElement('label');
      labelEl.className = 'field-group__label';
      labelEl.htmlFor = `pdf-field-${idx}`;
      labelEl.textContent = field.name;

      headerRow.append(labelEl);
      if (field.readOnly) {
        const roBadge = document.createElement('span');
        roBadge.className = 'meta-chip';
        roBadge.textContent = '唯讀';
        headerRow.append(roBadge);
      }

      card.append(headerRow);

      if (field.kind === 'text') {
        fieldValues.set(field.name, { name: field.name, kind: 'text', value: field.value });
        const inputEl = field.multiline
          ? document.createElement('textarea')
          : document.createElement('input');
        if (inputEl instanceof HTMLInputElement) {
          inputEl.type = 'text';
        } else {
          inputEl.rows = 3;
        }
        inputEl.id = `pdf-field-${idx}`;
        inputEl.className = 'text-input';
        inputEl.value = field.value;
        inputEl.disabled = field.readOnly;
        if (field.maxLength) inputEl.maxLength = field.maxLength;
        inputEl.setAttribute('data-field-name', field.name);
        inputEl.addEventListener('input', () => {
          fieldValues.set(field.name, { name: field.name, kind: 'text', value: inputEl.value });
        });
        card.append(inputEl);
      } else if (field.kind === 'checkbox') {
        fieldValues.set(field.name, {
          name: field.name,
          kind: 'checkbox',
          checked: Boolean(field.checked),
        });
        const row = document.createElement('label');
        row.className = 'checkbox-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.id = `pdf-field-${idx}`;
        cb.checked = Boolean(field.checked);
        cb.disabled = field.readOnly;
        cb.setAttribute('data-field-name', field.name);
        cb.addEventListener('change', () => {
          fieldValues.set(field.name, { name: field.name, kind: 'checkbox', checked: cb.checked });
        });
        const txt = document.createElement('span');
        txt.textContent = cb.checked ? '已勾選' : '未勾選';
        cb.addEventListener('change', () => {
          txt.textContent = cb.checked ? '已勾選' : '未勾選';
        });
        row.append(cb, txt);
        card.append(row);
      } else if (field.kind === 'radio') {
        fieldValues.set(field.name, { name: field.name, kind: 'radio', value: field.value });
        const group = document.createElement('div');
        group.className = 'radio-group';
        const options = field.options ?? [];
        for (const opt of options) {
          const rLabel = document.createElement('label');
          rLabel.className = 'checkbox-row';
          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = `pdf-radio-${idx}`;
          radio.value = opt;
          radio.checked = field.value === opt;
          radio.disabled = field.readOnly;
          radio.setAttribute('data-field-name', field.name);
          radio.addEventListener('change', () => {
            if (radio.checked) {
              fieldValues.set(field.name, { name: field.name, kind: 'radio', value: opt });
            }
          });
          const span = document.createElement('span');
          span.textContent = opt;
          rLabel.append(radio, span);
          group.append(rLabel);
        }
        card.append(group);
      } else if (field.kind === 'dropdown') {
        fieldValues.set(field.name, { name: field.name, kind: 'dropdown', value: field.value });
        const sel = document.createElement('select');
        sel.id = `pdf-field-${idx}`;
        sel.className = 'text-input';
        sel.disabled = field.readOnly;
        sel.setAttribute('data-field-name', field.name);

        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '（未選擇）';
        sel.append(emptyOpt);

        for (const opt of field.options ?? []) {
          const o = document.createElement('option');
          o.value = opt;
          o.textContent = opt;
          if (opt === field.value) o.selected = true;
          sel.append(o);
        }
        sel.addEventListener('change', () => {
          fieldValues.set(field.name, { name: field.name, kind: 'dropdown', value: sel.value });
        });
        card.append(sel);
      }

      fieldsListEl.append(card);
    });

    summary.textContent = `${fileName} · 共 ${totalPages} 頁 · 偵測到 ${fields.length} 個欄位（可編輯 ${editableCount} 個）`;
  }

  async function goToPage(pageNum: number): Promise<void> {
    if (!session) return;
    currentPage = Math.max(1, Math.min(totalPages, pageNum));
    pageChip.textContent = `第 ${currentPage} / ${totalPages} 頁`;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= totalPages;

    const token = ++previewSeq;
    const handle = session.renderPage(currentPage, 460);
    const blobUrl = await handle.promise;
    if (token !== previewSeq || !blobUrl) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      return;
    }

    if (currentPageBlobUrl) URL.revokeObjectURL(currentPageBlobUrl);
    currentPageBlobUrl = blobUrl;
    previewImg.src = blobUrl;
  }

  async function loadFormFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    panel.hidden = true;
    dropzone.setDisabled(true);
    shell.progress.setVisible(true);
    shell.progress.setProgress(25, `正在分析表單欄位：「${file.name}」...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const inspected = await runInspectFormInWorker({ name: file.name, bytes });

      if (inspected.hasXfa) {
        shell.pushAlert({
          variant: 'warning',
          title: '偵測到動態 XFA 表單',
          message: '此為動態 XFA 表單，瀏覽器無法直接編輯。',
          suggestion: '請改用 Adobe Acrobat Reader 填寫，或將該表單列印／另存為一般 PDF 後再使用本工具箱。',
        });
        return;
      }

      if (inspected.fields.length === 0) {
        shell.pushAlert({
          variant: 'info',
          title: '未偵測到可填寫的表單欄位',
          message: `「${file.name}」是一般靜態 PDF，檔案內沒有互動式 AcroForm 表單欄位。`,
          suggestion: '若僅需在頁面上簽名，可改用「簽名 PDF」工具；新增文字標註將於階段 4 的「編輯標註」提供。',
        });
        return;
      }

      const opened = await openPdfThumbnailSession(bytes, file.name, 'form-src');
      const prevSession = session;
      session = opened.session;
      if (prevSession) void prevSession.destroy();

      fileName = file.name;
      fileBytes = bytes;
      totalPages = inspected.pageCount;
      fields = inspected.fields;
      flatten = false;
      flattenCheck.checked = false;

      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      renderFieldsList();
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
      runBtn.disabled = !fileBytes || fields.length === 0;
    }
  }

  async function handleSaveForm(): Promise<void> {
    if (isBusy || !fileBytes || fields.length === 0) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(10, '正在背景寫入表單欄位...');
    runBtn.disabled = true;

    try {
      const updates = Array.from(fieldValues.values());
      const res = await runFillFormInWorker(
        { name: fileName, bytes: fileBytes },
        updates,
        flatten,
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const suffix = res.flattened ? '_已固定' : '_已填寫';
      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}${suffix}.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: res.flattened
          ? `已更新 ${res.updatedCount} 個欄位並固定為不可編輯（${formatFileSize(res.bytes.byteLength)}）。`
          : `已更新 ${res.updatedCount} 個欄位（仍保留可編輯狀態，${formatFileSize(res.bytes.byteLength)}）。`,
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
      runBtn.disabled = !fileBytes || fields.length === 0;
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      previewSeq += 1;
      if (currentPageBlobUrl) URL.revokeObjectURL(currentPageBlobUrl);
      releaseResultPreviews();
      if (session) {
        void session.destroy();
        session = null;
      }
      fileBytes = null;
    },
  };
}
