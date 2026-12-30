import { createAlertBanner } from '../components/alert-banner';
import { createFileDropzone } from '../components/file-dropzone';
import { createIcon } from '../components/icons';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { triggerTextDownload } from '../lib/download';
import {
  convertPagesToMarkdown,
  extractPageStructure,
  renderSafeMarkdownPreview,
  type PageTextInput,
} from '../lib/pdf-to-markdown';
import { classifyPdfError, formatFileSize } from '../lib/pdf-validation';
import { openPdfDocument } from '../lib/pdfjs';
import { PdfAppError } from '../types/pdf';

export function renderToMarkdownPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.toMarkdown;
  const shell = createToolShell({
    icon: 'markdown',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  // 依規格於畫面明確註明限制
  const caveatBanner = createAlertBanner({
    variant: 'info',
    title: copy.caveat.title,
    message: copy.caveat.message,
  });
  caveatBanner.setAttribute('data-testid', 'md-caveat');
  shell.workspace.append(caveatBanner);

  let fileName = '';
  let markdownText = '';
  let viewMode: 'source' | 'preview' = 'source';
  let isBusy = false;
  let cancelled = false;

  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      if (files[0]) void convertFile(files[0]);
    },
  });

  const resultPanel = document.createElement('section');
  resultPanel.className = 'tool-panel';
  resultPanel.hidden = true;
  resultPanel.setAttribute('data-testid', 'md-result-panel');

  const topBar = document.createElement('div');
  topBar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'md-summary');

  const topActions = document.createElement('div');
  topActions.className = 'merge-toolbar__actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'btn btn--secondary btn--sm';
  copyBtn.setAttribute('data-testid', 'md-copy-btn');
  copyBtn.textContent = copy.copyBtn;

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.className = 'btn btn--primary btn--sm';
  dlBtn.setAttribute('data-testid', 'md-download-btn');
  dlBtn.append(createIcon('download', 'icon icon--xs'));
  dlBtn.append(document.createTextNode(copy.downloadBtn));

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn--ghost btn--sm';
  resetBtn.textContent = UI_COPY.common.changeFile;
  resetBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  topActions.append(copyBtn, dlBtn, resetBtn);
  topBar.append(summary, topActions);

  const feedbackEl = document.createElement('p');
  feedbackEl.className = 'download-panel__feedback';
  feedbackEl.setAttribute('aria-live', 'polite');

  // 切換：Markdown 原始碼 / 簡易預覽
  const tabsRow = document.createElement('div');
  tabsRow.className = 'segmented-group';
  const sourceTab = document.createElement('button');
  sourceTab.type = 'button';
  sourceTab.className = 'segmented-btn segmented-btn--active';
  sourceTab.setAttribute('data-testid', 'md-tab-source');
  sourceTab.textContent = copy.tabSource;

  const previewTab = document.createElement('button');
  previewTab.type = 'button';
  previewTab.className = 'segmented-btn';
  previewTab.setAttribute('data-testid', 'md-tab-preview');
  previewTab.textContent = copy.tabPreview;
  tabsRow.append(sourceTab, previewTab);

  const sourceArea = document.createElement('textarea');
  sourceArea.className = 'md-source-area';
  sourceArea.rows = 18;
  sourceArea.setAttribute('aria-label', 'Markdown 原始碼');
  sourceArea.setAttribute('data-testid', 'md-source-textarea');
  sourceArea.addEventListener('input', () => {
    markdownText = sourceArea.value;
    if (viewMode === 'preview') renderPreview();
  });

  const previewBox = document.createElement('div');
  previewBox.className = 'md-preview-box';
  previewBox.hidden = true;
  previewBox.setAttribute('data-testid', 'md-preview-box');

  function renderPreview(): void {
    previewBox.replaceChildren(renderSafeMarkdownPreview(markdownText));
  }

  function switchView(next: 'source' | 'preview'): void {
    viewMode = next;
    sourceTab.classList.toggle('segmented-btn--active', viewMode === 'source');
    previewTab.classList.toggle('segmented-btn--active', viewMode === 'preview');
    sourceArea.hidden = viewMode !== 'source';
    previewBox.hidden = viewMode !== 'preview';
    if (viewMode === 'preview') {
      renderPreview();
    }
  }

  sourceTab.addEventListener('click', () => switchView('source'));
  previewTab.addEventListener('click', () => switchView('preview'));

  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(markdownText);
      feedbackEl.textContent = '已複製全部 Markdown 內容到剪貼簿。';
    } catch {
      sourceArea.focus();
      sourceArea.select();
      feedbackEl.textContent = '瀏覽器不允許自動寫入剪貼簿，已為您全選內容，請按 Ctrl+C 複製。';
    }
  });

  dlBtn.addEventListener('click', () => {
    const base = fileName.replace(/\.pdf$/i, '') || '轉換結果';
    const finalName = triggerTextDownload(markdownText, `${base}.md`, 'text/markdown; charset=utf-8');
    feedbackEl.textContent = `已開始下載「${finalName}」。`;
  });

  resultPanel.append(topBar, tabsRow, sourceArea, previewBox, feedbackEl);
  shell.workspace.append(dropzone.element, resultPanel);

  async function convertFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    cancelled = false;
    shell.clearAlerts();
    resultPanel.hidden = true;
    feedbackEl.textContent = '';
    dropzone.setDisabled(true);
    shell.setActiveStep(1);
    shell.progress.setVisible(true);
    shell.progress.setProgress(10, `正在讀取「${file.name}」文字內容...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { doc, destroy } = await openPdfDocument(bytes, file.name);
      const pagesInput: PageTextInput[] = [];

      try {
        const total = doc.numPages;
        for (let p = 1; p <= total; p += 1) {
          if (cancelled) return;
          shell.progress.setProgress(
            Math.round(12 + (p / total) * 76),
            `正在解析第 ${p} / ${total} 頁文字與座標...`,
          );

          const page = await doc.getPage(p);
          try {
            const pageData = await extractPageStructure(page, p);
            pagesInput.push(pageData);
          } finally {
            page.cleanup();
          }
        }
      } finally {
        await destroy();
      }

      if (cancelled) return;

      shell.progress.setProgress(95, '正在推斷標題、清單與表格結構...');
      const converted = convertPagesToMarkdown(pagesInput);

      fileName = file.name;
      markdownText = converted.markdown;
      sourceArea.value = markdownText;
      dropzone.element.classList.add('dropzone--compact');

      if (converted.likelyScanned) {
        shell.pushAlert({
          variant: 'warning',
          title: copy.scannedAlert.title,
          message: copy.scannedAlert.message,
          suggestion: copy.scannedAlert.suggestion,
        });
      }

      summary.textContent = `${fileName}（${formatFileSize(file.size)}）· 共 ${converted.pageCount} 頁 · 抽取 ${converted.totalChars} 字 · 偵測 ${converted.detectedHeadings} 個標題、${converted.detectedTables} 個表格`;
      resultPanel.hidden = false;
      switchView('source');
      shell.setActiveStep(3);
    } catch (err) {
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
      shell.setActiveStep(0);
    } finally {
      isBusy = false;
      dropzone.setDisabled(false);
      shell.progress.setVisible(false);
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      cancelled = true;
      previewBox.replaceChildren();
    },
  };
}
