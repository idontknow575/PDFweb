import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createIcon } from '../components/icons';
import {
  createPageThumbnailGrid,
  openPdfThumbnailSession,
  revokePageThumbnails,
  type PageThumbItem,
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
import { runRotateInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

export function renderRotatePage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.rotate;
  const shell = createToolShell({
    icon: 'rotate',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let pages: PageThumbItem[] = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let abortCtrl: AbortController | null = null;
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
  summary.setAttribute('data-testid', 'rotate-summary');

  const bulkControls = document.createElement('div');
  bulkControls.className = 'merge-toolbar__actions';

  const allLeftBtn = document.createElement('button');
  allLeftBtn.type = 'button';
  allLeftBtn.className = 'btn btn--secondary btn--sm';
  allLeftBtn.setAttribute('data-testid', 'rotate-all-left');
  allLeftBtn.append(createIcon('rotate-left', 'icon icon--xs'));
  allLeftBtn.append(document.createTextNode(copy.allLeftBtn));
  allLeftBtn.addEventListener('click', () => applyBulkDelta(270));

  const allRightBtn = document.createElement('button');
  allRightBtn.type = 'button';
  allRightBtn.className = 'btn btn--secondary btn--sm';
  allRightBtn.setAttribute('data-testid', 'rotate-all-right');
  allRightBtn.append(createIcon('rotate-right', 'icon icon--xs'));
  allRightBtn.append(document.createTextNode(copy.allRightBtn));
  allRightBtn.addEventListener('click', () => applyBulkDelta(90));

  const all180Btn = document.createElement('button');
  all180Btn.type = 'button';
  all180Btn.className = 'btn btn--secondary btn--sm';
  all180Btn.textContent = copy.all180Btn;
  all180Btn.addEventListener('click', () => applyBulkDelta(180));

  const resetAllBtn = document.createElement('button');
  resetAllBtn.type = 'button';
  resetAllBtn.className = 'btn btn--ghost btn--sm';
  resetAllBtn.textContent = copy.resetAllBtn;
  resetAllBtn.addEventListener('click', () => {
    if (isBusy) return;
    for (const p of pages) p.extraRotation = 0;
    refreshStatusAndDecorations();
  });

  bulkControls.append(allLeftBtn, allRightBtn, all180Btn, resetAllBtn);
  toolbar.append(summary, bulkControls);

  const gridContainer = document.createElement('div');
  gridContainer.className = 'thumb-grid-wrap';

  const grid = createPageThumbnailGrid(gridContainer, {
    targetWidth: 150,
    getSession: () => session ?? undefined,
    getDecoration: (item, index) => {
      const totalAngle = (item.baseRotation + item.extraRotation) % 360;
      const actions = document.createElement('div');
      actions.className = 'thumb-card__btn-row';

      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.className = 'icon-btn icon-btn--xs';
      leftBtn.title = '逆時針 90°';
      leftBtn.setAttribute('aria-label', `第 ${item.pageNumber} 頁左轉 90 度`);
      leftBtn.setAttribute('data-testid', `rotate-left-${index}`);
      leftBtn.disabled = isBusy;
      leftBtn.append(createIcon('rotate-left', 'icon icon--xs'));
      leftBtn.addEventListener('click', () => applySingleDelta(index, 270));

      const rightBtn = document.createElement('button');
      rightBtn.type = 'button';
      rightBtn.className = 'icon-btn icon-btn--xs';
      rightBtn.title = '順時針 90°';
      rightBtn.setAttribute('aria-label', `第 ${item.pageNumber} 頁右轉 90 度`);
      rightBtn.setAttribute('data-testid', `rotate-right-${index}`);
      rightBtn.disabled = isBusy;
      rightBtn.append(createIcon('rotate-right', 'icon icon--xs'));
      rightBtn.addEventListener('click', () => applySingleDelta(index, 90));

      actions.append(leftBtn, rightBtn);

      const badgeText =
        item.extraRotation !== 0
          ? `+${item.extraRotation}°（共 ${totalAngle}°）`
          : item.baseRotation !== 0
            ? `原 ${item.baseRotation}°`
            : undefined;

      return {
        label: `第 ${item.pageNumber} 頁`,
        badgeText,
        badgeVariant: item.extraRotation !== 0 ? 'accent' : 'default',
        selected: item.extraRotation !== 0,
        actions,
      };
    },
  });

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'rotate-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleRotate();
  });

  const actionBar = document.createElement('div');
  actionBar.className = 'tool-actions-bar';
  actionBar.append(runBtn);

  panel.append(toolbar, gridContainer, actionBar);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function refreshStatusAndDecorations(): void {
    const changed = pages.filter((p) => p.extraRotation !== 0).length;
    summary.textContent = `${fileName} · 共 ${pages.length} 頁 · 已調整 ${changed} 頁`;
    runBtn.disabled = isBusy || !fileBytes || pages.length === 0;
    // 原地更新 CSS transform 與標記，完全不重建 DOM 或重繪 PDF.js 畫布
    grid.updateDecorations();
  }

  function applyBulkDelta(delta: number): void {
    if (isBusy) return;
    for (const p of pages) {
      p.extraRotation = (p.extraRotation + delta) % 360;
    }
    refreshStatusAndDecorations();
  }

  function applySingleDelta(index: number, delta: number): void {
    if (isBusy || !pages[index]) return;
    pages[index].extraRotation = (pages[index].extraRotation + delta) % 360;
    refreshStatusAndDecorations();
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
      fileName = file.name;
      fileBytes = bytes;
      if (prevSession) void prevSession.destroy();

      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      grid.setItems(pages, { totalBytes: file.size });
      refreshStatusAndDecorations();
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
      refreshStatusAndDecorations();
    }
  }

  async function handleRotate(): Promise<void> {
    if (isBusy || !fileBytes) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(10, '正在背景套用頁面旋轉...');
    refreshStatusAndDecorations();

    try {
      const deltaMap: Record<number, number> = {};
      pages.forEach((p, idx) => {
        if (p.extraRotation !== 0) {
          deltaMap[idx] = p.extraRotation;
        }
      });

      const res = await runRotateInWorker(
        { name: fileName, bytes: fileBytes },
        deltaMap,
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_旋轉.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText:
          res.rotatedCount > 0
            ? `已成功旋轉 ${res.rotatedCount} 頁（檔案共 ${res.pageCount} 頁，${formatFileSize(res.bytes.byteLength)}）。`
            : `已輸出共 ${res.pageCount} 頁（未更動旋轉角度）。`,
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
      refreshStatusAndDecorations();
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
      fileBytes = null;
    },
  };
}
