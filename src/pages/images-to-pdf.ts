import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createIcon } from '../components/icons';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { normalizeImageForPdf } from '../lib/image-processing';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import type {
  ImageMarginPreset,
  ImageOrientation,
  ImagePageSize,
} from '../lib/stage2-ops';
import { runImagesToPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

interface QueuedImageItem {
  id: string;
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  previewBlobUrl: string;
  exifNormalized: boolean;
}

export function renderImagesToPdfPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.imagesToPdf;
  const shell = createToolShell({
    icon: 'image-in',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let items: QueuedImageItem[] = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;
  let draggedId: string | null = null;
  let nextSeq = 1;

  let pageSize: ImagePageSize = 'fit';
  let orientation: ImageOrientation = 'auto';
  let margin: ImageMarginPreset = 'small';

  const dropzone = createFileDropzone({
    accept: 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp',
    multiple: true,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      void handleAddImages(files);
    },
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'img2pdf-summary');

  const toolbarActions = document.createElement('div');
  toolbarActions.className = 'merge-toolbar__actions';

  const addMoreBtn = document.createElement('button');
  addMoreBtn.type = 'button';
  addMoreBtn.className = 'btn btn--secondary btn--sm';
  addMoreBtn.textContent = copy.addMoreBtn;
  addMoreBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn btn--ghost btn--sm';
  clearBtn.textContent = UI_COPY.common.clearList;
  clearBtn.addEventListener('click', () => {
    if (isBusy) return;
    releaseItems();
    items = [];
    shell.clearAlerts();
    renderState();
  });

  toolbarActions.append(addMoreBtn, clearBtn);
  toolbar.append(summary, toolbarActions);

  const listEl = document.createElement('ul');
  listEl.className = 'pdf-queue';
  listEl.setAttribute('data-testid', 'img2pdf-queue');

  // 版面設定
  const settingsGrid = document.createElement('div');
  settingsGrid.className = 'form-grid-3';

  const sizeGroup = document.createElement('div');
  sizeGroup.className = 'field-group';
  const sizeLabel = document.createElement('label');
  sizeLabel.className = 'field-group__label';
  sizeLabel.htmlFor = 'img2pdf-size';
  sizeLabel.textContent = copy.pageSizeLabel;
  const sizeSelect = document.createElement('select');
  sizeSelect.id = 'img2pdf-size';
  sizeSelect.className = 'text-input';
  sizeSelect.setAttribute('data-testid', 'img2pdf-size');
  [
    { v: 'fit', t: '符合圖片原尺寸（無白邊）' },
    { v: 'a4', t: 'A4（210 × 297 mm）' },
    { v: 'letter', t: 'Letter（8.5 × 11 吋）' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    sizeSelect.append(opt);
  });
  sizeGroup.append(sizeLabel, sizeSelect);

  const orientGroup = document.createElement('div');
  orientGroup.className = 'field-group';
  const orientLabel = document.createElement('label');
  orientLabel.className = 'field-group__label';
  orientLabel.htmlFor = 'img2pdf-orient';
  orientLabel.textContent = copy.orientationLabel;
  const orientSelect = document.createElement('select');
  orientSelect.id = 'img2pdf-orient';
  orientSelect.className = 'text-input';
  orientSelect.setAttribute('data-testid', 'img2pdf-orient');
  [
    { v: 'auto', t: '依圖片自動轉向' },
    { v: 'portrait', t: '直向' },
    { v: 'landscape', t: '橫向' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    orientSelect.append(opt);
  });
  orientGroup.append(orientLabel, orientSelect);

  const marginGroup = document.createElement('div');
  marginGroup.className = 'field-group';
  const marginLabel = document.createElement('label');
  marginLabel.className = 'field-group__label';
  marginLabel.htmlFor = 'img2pdf-margin';
  marginLabel.textContent = copy.marginLabel;
  const marginSelect = document.createElement('select');
  marginSelect.id = 'img2pdf-margin';
  marginSelect.className = 'text-input';
  marginSelect.setAttribute('data-testid', 'img2pdf-margin');
  [
    { v: 'none', t: '無邊距' },
    { v: 'small', t: '小邊距（約 6 mm）' },
    { v: 'medium', t: '中邊距（約 12 mm）' },
    { v: 'large', t: '大邊距（約 19 mm）' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    if (o.v === margin) opt.selected = true;
    marginSelect.append(opt);
  });
  marginGroup.append(marginLabel, marginSelect);

  function syncLayoutVisibility(): void {
    const isFit = pageSize === 'fit';
    orientGroup.hidden = isFit;
    marginGroup.hidden = isFit;
  }

  sizeSelect.addEventListener('change', () => {
    pageSize = sizeSelect.value as ImagePageSize;
    syncLayoutVisibility();
  });
  orientSelect.addEventListener('change', () => {
    orientation = orientSelect.value as ImageOrientation;
  });
  marginSelect.addEventListener('change', () => {
    margin = marginSelect.value as ImageMarginPreset;
  });

  settingsGrid.append(sizeGroup, orientGroup, marginGroup);
  syncLayoutVisibility();

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'img2pdf-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleConvert();
  });

  const actionBar = document.createElement('div');
  actionBar.className = 'tool-actions-bar';
  actionBar.append(runBtn);

  panel.append(toolbar, listEl, settingsGrid, actionBar);
  shell.workspace.append(dropzone.element, panel);

  function releaseItems(): void {
    for (const it of items) {
      URL.revokeObjectURL(it.previewBlobUrl);
    }
  }

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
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

  function reorderById(fromId: string, toId: string): void {
    const fromIdx = items.findIndex((i) => i.id === fromId);
    const toIdx = items.findIndex((i) => i.id === toId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const copy = [...items];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    items = copy;
    renderState();
  }

  function removeItem(id: string): void {
    const target = items.find((i) => i.id === id);
    if (target) URL.revokeObjectURL(target.previewBlobUrl);
    items = items.filter((i) => i.id !== id);
    renderState();
  }

  function renderQueue(): void {
    listEl.replaceChildren();
    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'pdf-queue__item';
      li.draggable = !isBusy;
      li.setAttribute('data-testid', `img2pdf-item-${index}`);

      li.addEventListener('dragstart', (e) => {
        draggedId = item.id;
        li.classList.add('pdf-queue__item--dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.id);
        }
      });
      li.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (draggedId && draggedId !== item.id) li.classList.add('pdf-queue__item--over');
      });
      li.addEventListener('dragleave', () => li.classList.remove('pdf-queue__item--over'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        li.classList.remove('pdf-queue__item--over');
        if (draggedId) reorderById(draggedId, item.id);
      });
      li.addEventListener('dragend', () => {
        draggedId = null;
        li.classList.remove('pdf-queue__item--dragging', 'pdf-queue__item--over');
      });

      const orderBadge = document.createElement('div');
      orderBadge.className = 'pdf-queue__order';
      orderBadge.append(createIcon('grip', 'icon icon--sm'));
      const orderNum = document.createElement('span');
      orderNum.textContent = String(index + 1);
      orderBadge.append(orderNum);

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'pdf-queue__thumb';
      const img = document.createElement('img');
      img.src = item.previewBlobUrl;
      img.alt = `${item.name} 預覽`;
      img.className = 'pdf-queue__thumb-img';
      thumbWrap.append(img);

      const info = document.createElement('div');
      info.className = 'pdf-queue__info';
      const nameEl = document.createElement('p');
      nameEl.className = 'pdf-queue__name';
      nameEl.textContent = item.name;
      nameEl.title = item.name;

      const meta = document.createElement('div');
      meta.className = 'pdf-queue__meta';
      const dimChip = document.createElement('span');
      dimChip.className = 'meta-chip';
      dimChip.textContent = `${item.width} × ${item.height} px`;
      const sizeChip = document.createElement('span');
      sizeChip.className = 'meta-chip';
      sizeChip.textContent = formatFileSize(item.bytes.byteLength);
      meta.append(dimChip, sizeChip);

      if (item.exifNormalized) {
        const exifChip = document.createElement('span');
        exifChip.className = 'meta-chip meta-chip--accent';
        exifChip.textContent = '已校正 EXIF 方向';
        meta.append(exifChip);
      }

      info.append(nameEl, meta);

      const controls = document.createElement('div');
      controls.className = 'pdf-queue__controls';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'icon-btn';
      upBtn.title = '上移';
      upBtn.setAttribute('aria-label', `將 ${item.name} 上移`);
      upBtn.setAttribute('data-testid', `img2pdf-up-${index}`);
      upBtn.disabled = isBusy || index === 0;
      upBtn.append(createIcon('up', 'icon icon--sm'));
      upBtn.addEventListener('click', () => moveItem(index, -1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'icon-btn';
      downBtn.title = '下移';
      downBtn.setAttribute('aria-label', `將 ${item.name} 下移`);
      downBtn.setAttribute('data-testid', `img2pdf-down-${index}`);
      downBtn.disabled = isBusy || index === items.length - 1;
      downBtn.append(createIcon('down', 'icon icon--sm'));
      downBtn.addEventListener('click', () => moveItem(index, 1));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn icon-btn--danger';
      delBtn.title = '移除';
      delBtn.setAttribute('aria-label', `移除 ${item.name}`);
      delBtn.setAttribute('data-testid', `img2pdf-del-${index}`);
      delBtn.disabled = isBusy;
      delBtn.append(createIcon('trash', 'icon icon--sm'));
      delBtn.addEventListener('click', () => removeItem(item.id));

      controls.append(upBtn, downBtn, delBtn);
      li.append(orderBadge, thumbWrap, info, controls);
      listEl.append(li);
    });
  }

  function renderState(): void {
    const hasItems = items.length > 0;
    panel.hidden = !hasItems;
    dropzone.element.classList.toggle('dropzone--compact', hasItems);
    dropzone.setDisabled(isBusy);
    addMoreBtn.disabled = isBusy;
    clearBtn.disabled = isBusy;
    runBtn.disabled = isBusy || !hasItems;

    if (!hasItems) {
      shell.setActiveStep(0);
      return;
    }

    const totalSize = items.reduce((s, i) => s + i.bytes.byteLength, 0);
    summary.textContent = `已加入 ${items.length} 張圖片 · 總計 ${formatFileSize(totalSize)}`;
    renderQueue();
    if (shell.result.hidden) {
      shell.setActiveStep(isBusy ? 2 : 1);
    }
  }

  async function handleAddImages(files: File[]): Promise<void> {
    if (isBusy || files.length === 0) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    shell.progress.setVisible(true);
    renderState();

    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        shell.progress.setProgress(
          Math.round(((i + 0.5) / files.length) * 100),
          `正在解碼並檢查圖片方向：「${file.name}」(${i + 1}/${files.length})...`,
        );

        try {
          const norm = await normalizeImageForPdf(file);
          items.push({
            id: `img-${nextSeq++}`,
            name: file.name,
            bytes: norm.bytes,
            mimeType: norm.mimeType,
            width: norm.width,
            height: norm.height,
            previewBlobUrl: norm.previewBlobUrl,
            exifNormalized: norm.exifNormalized,
          });
        } catch (err) {
          const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
          shell.pushAlert({
            variant: 'error',
            title: appErr.title,
            message: appErr.message,
            suggestion: appErr.suggestion,
          });
        }
      }
    } finally {
      isBusy = false;
      shell.progress.setVisible(false);
      renderState();
    }
  }

  async function handleConvert(): Promise<void> {
    if (isBusy || items.length === 0) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在背景組裝 PDF...');
    renderState();

    try {
      const res = await runImagesToPdfInWorker(
        items.map((it) => ({ name: it.name, bytes: it.bytes, mimeType: it.mimeType })),
        { pageSize, orientation, margin },
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const firstBase = items[0].name.replace(/\.[^.]+$/, '') || '圖片彙整';
      const defaultName = sanitizeOutputFilename(`${firstBase}_轉PDF.pdf`);

      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已將 ${res.pageCount} 張圖片組合成單一 PDF（${formatFileSize(res.bytes.byteLength)}）。`,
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
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err);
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
      renderState();
    }
  }

  renderState();

  return {
    element: shell.page,
    cleanup: () => {
      releaseItems();
      items = [];
      releaseResultPreviews();
    },
  };
}
