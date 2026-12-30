import { createAlertBanner, type AlertItem } from '../components/alert-banner';
import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createIcon } from '../components/icons';
import { createProgressBar } from '../components/progress-bar';
import { UI_COPY } from '../content/ui-copy';
import { runMergeInWorker } from '../lib/worker-client';
import {
  SINGLE_FILE_WARN_BYTES,
  TOTAL_FILES_WARN_BYTES,
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import {
  inspectPdfForPreview,
  renderPreviewStrip,
  type PageThumbnailItem,
} from '../lib/pdfjs';
import { PdfAppError } from '../types/pdf';

interface QueuedPdfItem {
  id: string;
  name: string;
  bytes: Uint8Array;
  size: number;
  pageCount: number;
  firstPageRotation: number;
  hasRotatedPages: boolean;
  previewBlobUrl: string | null;
}

export function renderMergePage(): { element: HTMLElement; cleanup: () => void } {
  const page = document.createElement('div');
  page.className = 'page-tool';

  let items: QueuedPdfItem[] = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;
  let draggedId: string | null = null;
  let customOutputName = '';
  let nextSeq = 1;

  // 頁面標頭
  const header = document.createElement('header');
  header.className = 'tool-header';

  const backLink = document.createElement('a');
  backLink.href = '#/';
  backLink.className = 'back-link';
  backLink.append(createIcon('back', 'icon icon--sm'));
  const backText = document.createElement('span');
  backText.textContent = UI_COPY.common.backHome;
  backLink.append(backText);

  const titleRow = document.createElement('div');
  titleRow.className = 'tool-header__title-row';

  const titleIcon = document.createElement('div');
  titleIcon.className = 'tool-header__icon';
  titleIcon.append(createIcon('merge', 'icon icon--md'));

  const titleBlock = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'tool-header__title';
  h1.textContent = UI_COPY.tools.merge.title;

  const desc = document.createElement('p');
  desc.className = 'tool-header__desc';
  desc.textContent = UI_COPY.tools.merge.description;

  titleBlock.append(h1, desc);
  titleRow.append(titleIcon, titleBlock);
  header.append(backLink, titleRow);

  // 步驟指示列
  const stepper = document.createElement('ol');
  stepper.className = 'stepper';
  const stepLabels = UI_COPY.tools.merge.steps;
  const stepEls = stepLabels.map((label) => {
    const li = document.createElement('li');
    li.className = 'stepper__item';
    li.textContent = label;
    stepper.append(li);
    return li;
  });

  function setActiveStep(stepIndex: number): void {
    stepEls.forEach((el, idx) => {
      el.classList.toggle('stepper__item--active', idx === stepIndex);
      el.classList.toggle('stepper__item--done', idx < stepIndex);
    });
  }

  // 訊息容器（錯誤／警告）
  const alertsContainer = document.createElement('div');
  alertsContainer.className = 'alerts-stack';
  alertsContainer.setAttribute('data-testid', 'alerts-stack');

  function pushAlert(alert: AlertItem): void {
    alertsContainer.append(createAlertBanner(alert, () => {}));
  }

  function clearAlerts(): void {
    alertsContainer.replaceChildren();
  }

  // 進度列
  const progressBar = createProgressBar(UI_COPY.common.progressPreparing);

  // 主工作區（上傳、清單、控制列）
  const workspace = document.createElement('div');
  workspace.className = 'tool-workspace';

  // 結果區
  const resultContainer = document.createElement('div');
  resultContainer.className = 'tool-result';
  resultContainer.hidden = true;

  // 檔案上傳區
  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: true,
    title: UI_COPY.tools.merge.dropzone.title,
    subtitle: UI_COPY.tools.merge.dropzone.subtitle,
    buttonText: UI_COPY.tools.merge.dropzone.buttonText,
    onFiles: (files) => {
      void handleAddFiles(files);
    },
  });

  // 清單與設定區
  const listSection = document.createElement('section');
  listSection.className = 'merge-list-section';
  listSection.hidden = true;

  const listToolbar = document.createElement('div');
  listToolbar.className = 'merge-toolbar';

  const listSummary = document.createElement('p');
  listSummary.className = 'merge-toolbar__summary';
  listSummary.setAttribute('data-testid', 'merge-summary');

  const toolbarActions = document.createElement('div');
  toolbarActions.className = 'merge-toolbar__actions';

  const addMoreBtn = document.createElement('button');
  addMoreBtn.type = 'button';
  addMoreBtn.className = 'btn btn--secondary btn--sm';
  addMoreBtn.textContent = UI_COPY.tools.merge.addMoreBtn;
  addMoreBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  const clearAllBtn = document.createElement('button');
  clearAllBtn.type = 'button';
  clearAllBtn.className = 'btn btn--ghost btn--sm';
  clearAllBtn.textContent = UI_COPY.common.clearList;
  clearAllBtn.addEventListener('click', () => {
    if (isBusy) return;
    releaseItemUrls();
    items = [];
    customOutputName = '';
    clearAlerts();
    renderState();
  });

  toolbarActions.append(addMoreBtn, clearAllBtn);
  listToolbar.append(listSummary, toolbarActions);

  const fileListEl = document.createElement('ul');
  fileListEl.className = 'pdf-queue';
  fileListEl.setAttribute('data-testid', 'pdf-queue');

  // 輸出設定與執行按鈕
  const actionPanel = document.createElement('div');
  actionPanel.className = 'merge-action-panel';

  const nameField = document.createElement('div');
  nameField.className = 'field-group';

  const nameLabel = document.createElement('label');
  nameLabel.className = 'field-group__label';
  nameLabel.htmlFor = 'merge-output-name';
  nameLabel.textContent = UI_COPY.tools.merge.outputNameLabel;

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'merge-output-name';
  nameInput.className = 'text-input';
  nameInput.placeholder = UI_COPY.tools.merge.outputNamePlaceholder;
  nameInput.addEventListener('input', () => {
    customOutputName = nameInput.value;
  });

  nameField.append(nameLabel, nameInput);

  const mergeBtn = document.createElement('button');
  mergeBtn.type = 'button';
  mergeBtn.className = 'btn btn--primary btn--lg';
  mergeBtn.setAttribute('data-testid', 'merge-btn');
  mergeBtn.textContent = UI_COPY.tools.merge.runBtn;
  mergeBtn.addEventListener('click', () => {
    void handleMerge();
  });

  const hintText = document.createElement('p');
  hintText.className = 'merge-action-panel__hint';
  hintText.setAttribute('data-testid', 'merge-hint');

  actionPanel.append(nameField, mergeBtn, hintText);
  listSection.append(listToolbar, fileListEl, actionPanel);
  workspace.append(dropzone.element, listSection);

  page.append(header, stepper, alertsContainer, progressBar.element, workspace, resultContainer);

  function releaseItemUrls(): void {
    for (const item of items) {
      if (item.previewBlobUrl) {
        URL.revokeObjectURL(item.previewBlobUrl);
      }
    }
  }

  function releaseResultPreviews(): void {
    for (const thumb of resultPreviews) {
      URL.revokeObjectURL(thumb.blobUrl);
    }
    resultPreviews = [];
  }

  function getDefaultOutputName(): string {
    if (customOutputName.trim()) {
      return sanitizeOutputFilename(customOutputName);
    }
    if (items.length > 0) {
      const firstBase = items[0].name.replace(/\.pdf$/i, '');
      return sanitizeOutputFilename(`${firstBase}_合併.pdf`);
    }
    return '合併結果.pdf';
  }

  function moveItem(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    items = copy;
    renderState();
  }

  function reorderById(sourceId: string, targetId: string): void {
    if (sourceId === targetId) return;
    const fromIdx = items.findIndex((item) => item.id === sourceId);
    const toIdx = items.findIndex((item) => item.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const copy = [...items];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    items = copy;
    renderState();
  }

  function removeItem(id: string): void {
    const target = items.find((item) => item.id === id);
    if (target?.previewBlobUrl) {
      URL.revokeObjectURL(target.previewBlobUrl);
    }
    items = items.filter((item) => item.id !== id);
    renderState();
  }

  function renderQueueItems(): void {
    fileListEl.replaceChildren();

    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'pdf-queue__item';
      li.draggable = !isBusy;
      li.dataset.itemId = item.id;
      li.setAttribute('data-testid', `queue-item-${index}`);

      li.addEventListener('dragstart', (e) => {
        if (isBusy) return;
        draggedId = item.id;
        li.classList.add('pdf-queue__item--dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.id);
        }
      });

      li.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (draggedId && draggedId !== item.id) {
          li.classList.add('pdf-queue__item--over');
        }
      });

      li.addEventListener('dragleave', () => {
        li.classList.remove('pdf-queue__item--over');
      });

      li.addEventListener('drop', (e) => {
        e.preventDefault();
        li.classList.remove('pdf-queue__item--over');
        if (draggedId) {
          reorderById(draggedId, item.id);
        }
      });

      li.addEventListener('dragend', () => {
        draggedId = null;
        li.classList.remove('pdf-queue__item--dragging');
        li.classList.remove('pdf-queue__item--over');
      });

      const orderBadge = document.createElement('div');
      orderBadge.className = 'pdf-queue__order';
      orderBadge.append(createIcon('grip', 'icon icon--sm'));
      const orderNum = document.createElement('span');
      orderNum.textContent = String(index + 1);
      orderBadge.append(orderNum);

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'pdf-queue__thumb';
      if (item.previewBlobUrl) {
        const img = document.createElement('img');
        img.src = item.previewBlobUrl;
        img.alt = `${item.name} 第 1 頁預覽`;
        img.className = 'pdf-queue__thumb-img';
        thumbWrap.append(img);
      } else {
        const fallback = document.createElement('span');
        fallback.className = 'pdf-queue__thumb-fallback';
        fallback.textContent = 'PDF';
        thumbWrap.append(fallback);
      }

      const info = document.createElement('div');
      info.className = 'pdf-queue__info';

      const nameEl = document.createElement('p');
      nameEl.className = 'pdf-queue__name';
      nameEl.textContent = item.name;
      nameEl.title = item.name;

      const metaEl = document.createElement('div');
      metaEl.className = 'pdf-queue__meta';

      const pagesChip = document.createElement('span');
      pagesChip.className = 'meta-chip';
      pagesChip.textContent = `${item.pageCount} 頁`;

      const sizeChip = document.createElement('span');
      sizeChip.className = 'meta-chip';
      sizeChip.textContent = formatFileSize(item.size);

      metaEl.append(pagesChip, sizeChip);

      if (item.hasRotatedPages) {
        const rotChip = document.createElement('span');
        rotChip.className = 'meta-chip meta-chip--accent';
        rotChip.textContent =
          item.firstPageRotation !== 0
            ? `含旋轉頁（首頁 ${item.firstPageRotation}°）`
            : '含旋轉頁（合併時保留方向）';
        metaEl.append(rotChip);
      }

      info.append(nameEl, metaEl);

      const controls = document.createElement('div');
      controls.className = 'pdf-queue__controls';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'icon-btn';
      upBtn.title = '上移';
      upBtn.setAttribute('aria-label', `將 ${item.name} 上移`);
      upBtn.setAttribute('data-testid', `move-up-${index}`);
      upBtn.disabled = isBusy || index === 0;
      upBtn.append(createIcon('up', 'icon icon--sm'));
      upBtn.addEventListener('click', () => moveItem(index, -1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'icon-btn';
      downBtn.title = '下移';
      downBtn.setAttribute('aria-label', `將 ${item.name} 下移`);
      downBtn.setAttribute('data-testid', `move-down-${index}`);
      downBtn.disabled = isBusy || index === items.length - 1;
      downBtn.append(createIcon('down', 'icon icon--sm'));
      downBtn.addEventListener('click', () => moveItem(index, 1));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn icon-btn--danger';
      delBtn.title = '移除';
      delBtn.setAttribute('aria-label', `移除 ${item.name}`);
      delBtn.setAttribute('data-testid', `remove-item-${index}`);
      delBtn.disabled = isBusy;
      delBtn.append(createIcon('trash', 'icon icon--sm'));
      delBtn.addEventListener('click', () => removeItem(item.id));

      controls.append(upBtn, downBtn, delBtn);
      li.append(orderBadge, thumbWrap, info, controls);
      fileListEl.append(li);
    });
  }

  function renderState(): void {
    const hasItems = items.length > 0;
    listSection.hidden = !hasItems;
    dropzone.element.classList.toggle('dropzone--compact', hasItems);
    dropzone.setDisabled(isBusy);
    addMoreBtn.disabled = isBusy;
    clearAllBtn.disabled = isBusy;

    if (!hasItems) {
      setActiveStep(0);
      return;
    }

    const totalPages = items.reduce((sum, item) => sum + item.pageCount, 0);
    const totalSize = items.reduce((sum, item) => sum + item.size, 0);
    listSummary.textContent = `已加入 ${items.length} 個檔案 · 共 ${totalPages} 頁 · 總大小 ${formatFileSize(totalSize)}`;

    if (!customOutputName) {
      nameInput.value = getDefaultOutputName();
    }

    renderQueueItems();

    const canMerge = items.length >= 2 && !isBusy;
    mergeBtn.disabled = !canMerge;
    hintText.textContent =
      items.length < 2
        ? UI_COPY.tools.merge.needMoreHint
        : UI_COPY.tools.merge.reorderHint;

    if (resultContainer.hidden) {
      setActiveStep(isBusy ? 2 : 1);
    } else {
      setActiveStep(3);
    }
  }

  async function handleAddFiles(files: File[]): Promise<void> {
    if (isBusy || files.length === 0) return;
    isBusy = true;
    clearAlerts();
    resultContainer.hidden = true;
    workspace.hidden = false;
    progressBar.setVisible(true);
    renderState();

    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        progressBar.setProgress(
          Math.round(((i + 0.3) / files.length) * 100),
          `正在讀取並檢查「${file.name}」(${i + 1}/${files.length})...`,
        );

        if (file.size > SINGLE_FILE_WARN_BYTES) {
          pushAlert({
            variant: 'warning',
            title: '檔案體積較大',
            message: `「${file.name}」大小為 ${formatFileSize(file.size)}，在瀏覽器內處理可能需要較多記憶體與時間。`,
            suggestion: '若出現記憶體不足，建議先關閉其他分頁或改用分批合併。',
          });
        }

        let bytes: Uint8Array;
        try {
          const buffer = await file.arrayBuffer();
          bytes = new Uint8Array(buffer);
        } catch (err) {
          const appErr = classifyPdfError(err, file.name);
          pushAlert({
            variant: 'error',
            title: appErr.title,
            message: appErr.message,
            suggestion: appErr.suggestion,
          });
          continue;
        }

        try {
          const info = await inspectPdfForPreview(bytes, file.name);
          items.push({
            id: `pdf-${nextSeq++}`,
            name: file.name,
            bytes,
            size: file.size,
            pageCount: info.pageCount,
            firstPageRotation: info.firstPageRotation,
            hasRotatedPages: info.hasRotatedPages,
            previewBlobUrl: info.previewBlobUrl,
          });
        } catch (err) {
          const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
          pushAlert({
            variant: 'error',
            title: appErr.title,
            message: appErr.message,
            suggestion: appErr.suggestion,
          });
        }
      }

      const combinedBytes = items.reduce((sum, item) => sum + item.size, 0);
      if (combinedBytes > TOTAL_FILES_WARN_BYTES) {
        pushAlert({
          variant: 'warning',
          title: '總檔案大小較大',
          message: `目前已加入檔案總計 ${formatFileSize(combinedBytes)}，合併時瀏覽器會短暫佔用較多記憶體。`,
          suggestion: '如遇到記憶體不足，可將檔案分兩批合併後再合併成品。',
        });
      }
    } finally {
      isBusy = false;
      progressBar.setVisible(false);
      renderState();
    }
  }

  async function handleMerge(): Promise<void> {
    if (isBusy || items.length < 2) return;
    isBusy = true;
    clearAlerts();
    setActiveStep(2);
    progressBar.setVisible(true);
    progressBar.setProgress(5, '正在啟動合併程序...');
    renderState();

    try {
      const result = await runMergeInWorker(
        items.map((item) => ({ name: item.name, bytes: item.bytes })),
        (p) => {
          progressBar.setProgress(p.percent, p.label);
        },
      );

      progressBar.setProgress(96, '正在產生合併結果預覽...');
      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(result.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const outputName = getDefaultOutputName();
      const summaryParts = [
        `已成功將 ${result.sourceCount} 份 PDF 合併為 1 份文件（共 ${result.pageCount} 頁）。`,
      ];
      if (result.rotatedPageCount > 0) {
        summaryParts.push(`已完整保留 ${result.rotatedPageCount} 個旋轉頁面的原始方向。`);
      }

      const downloadPanel = createDownloadPanel({
        bytes: result.bytes,
        defaultFileName: outputName,
        pageCount: result.pageCount,
        summaryText: summaryParts.join(' '),
        previews: resultPreviews,
        onReset: () => {
          releaseResultPreviews();
          resultContainer.replaceChildren();
          resultContainer.hidden = true;
          workspace.hidden = false;
          renderState();
        },
      });

      resultContainer.replaceChildren(downloadPanel);
      workspace.hidden = true;
      resultContainer.hidden = false;
      setActiveStep(3);
    } catch (err) {
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err);
      pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      progressBar.setVisible(false);
      renderState();
    }
  }

  renderState();

  return {
    element: page,
    cleanup: () => {
      releaseItemUrls();
      releaseResultPreviews();
    },
  };
}
