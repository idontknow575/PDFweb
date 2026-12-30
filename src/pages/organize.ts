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
  SINGLE_FILE_WARN_BYTES,
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import { runOrganizeInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

interface LoadedSource {
  id: string;
  name: string;
  bytes: Uint8Array;
  session: PdfThumbnailSession;
}

export function renderOrganizePage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.organize;
  const shell = createToolShell({
    icon: 'organize',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  const sources = new Map<string, LoadedSource>();
  let sourceSeq = 1;
  let primaryName = '';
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
      if (files[0]) void loadPrimaryFile(files[0]);
    },
  });

  const insertInput = document.createElement('input');
  insertInput.type = 'file';
  insertInput.accept = '.pdf,application/pdf';
  insertInput.className = 'sr-only';
  insertInput.setAttribute('data-testid', 'organize-insert-input');
  insertInput.addEventListener('change', () => {
    const f = insertInput.files?.[0];
    insertInput.value = '';
    if (f) void insertExternalFile(f);
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'organize-summary');

  const toolbarBtns = document.createElement('div');
  toolbarBtns.className = 'merge-toolbar__actions';

  const insertBtn = document.createElement('button');
  insertBtn.type = 'button';
  insertBtn.className = 'btn btn--secondary btn--sm';
  insertBtn.setAttribute('data-testid', 'organize-insert-btn');
  insertBtn.append(createIcon('plus', 'icon icon--xs'));
  const insertText = document.createElement('span');
  insertText.textContent = copy.insertBtn;
  insertBtn.append(insertText);
  insertBtn.addEventListener('click', () => {
    if (!isBusy) insertInput.click();
  });

  const resetFileBtn = document.createElement('button');
  resetFileBtn.type = 'button';
  resetFileBtn.className = 'btn btn--ghost btn--sm';
  resetFileBtn.textContent = copy.resetFileBtn;
  resetFileBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  toolbarBtns.append(insertBtn, resetFileBtn);
  toolbar.append(summary, toolbarBtns);

  const tip = document.createElement('p');
  tip.className = 'field-group__hint';
  tip.textContent = copy.tip;

  const gridContainer = document.createElement('div');
  gridContainer.className = 'thumb-grid-wrap';

  const grid = createPageThumbnailGrid(gridContainer, {
    targetWidth: 150,
    draggable: true,
    emptyText: copy.emptyText,
    getSession: (sourceId) => sources.get(sourceId)?.session,
    onReorder: (fromUid, toUid) => reorderByUid(fromUid, toUid),
    getDecoration: (item, index, total) => {
      const isInserted = item.sourceId !== 'src-1';
      const actions = document.createElement('div');
      actions.className = 'thumb-card__btn-row';

      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.className = 'icon-btn icon-btn--xs';
      leftBtn.title = '前移一頁';
      leftBtn.setAttribute('aria-label', `將第 ${index + 1} 頁前移`);
      leftBtn.setAttribute('data-testid', `org-left-${index}`);
      leftBtn.disabled = isBusy || index === 0;
      leftBtn.append(createIcon('left', 'icon icon--xs'));
      leftBtn.addEventListener('click', () => movePage(index, -1));

      const rightBtn = document.createElement('button');
      rightBtn.type = 'button';
      rightBtn.className = 'icon-btn icon-btn--xs';
      rightBtn.title = '後移一頁';
      rightBtn.setAttribute('aria-label', `將第 ${index + 1} 頁後移`);
      rightBtn.setAttribute('data-testid', `org-right-${index}`);
      rightBtn.disabled = isBusy || index === total - 1;
      rightBtn.append(createIcon('right', 'icon icon--xs'));
      rightBtn.addEventListener('click', () => movePage(index, 1));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn icon-btn--xs icon-btn--danger';
      delBtn.title = '刪除此頁';
      delBtn.setAttribute('aria-label', `刪除第 ${index + 1} 頁`);
      delBtn.setAttribute('data-testid', `org-del-${index}`);
      delBtn.disabled = isBusy;
      delBtn.append(createIcon('trash', 'icon icon--xs'));
      delBtn.addEventListener('click', () => deletePage(item.uid));

      actions.append(leftBtn, rightBtn, delBtn);

      return {
        label: `第 ${index + 1} 頁${isInserted ? `（插入自 ${item.sourceName} P.${item.pageNumber}）` : `（原第 ${item.pageNumber} 頁）`}`,
        badgeText: isInserted ? '插入頁' : undefined,
        badgeVariant: isInserted ? 'success' : 'default',
        actions,
      };
    },
  });

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'organize-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleOrganize();
  });

  const actionBar = document.createElement('div');
  actionBar.className = 'tool-actions-bar';
  actionBar.append(runBtn);

  panel.append(insertInput, toolbar, tip, gridContainer, actionBar);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function destroyAllSources(): void {
    for (const src of sources.values()) {
      void src.session.destroy();
    }
    sources.clear();
  }

  function totalSourceBytes(): number {
    let total = 0;
    for (const src of sources.values()) total += src.bytes.byteLength;
    return total;
  }

  function syncToolbar(): void {
    summary.textContent = `${primaryName} · 目前保留 ${pages.length} 頁（來自 ${sources.size} 份檔案）`;
    runBtn.disabled = isBusy || pages.length === 0;
    insertBtn.disabled = isBusy;
  }

  function movePage(index: number, delta: number): void {
    if (isBusy) return;
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    const copy = [...pages];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    pages = copy;
    syncToolbar();
    grid.setItems(pages, { totalBytes: totalSourceBytes(), keepMode: true });
  }

  function reorderByUid(fromUid: string, toUid: string): void {
    if (isBusy) return;
    const fromIdx = pages.findIndex((p) => p.uid === fromUid);
    const toIdx = pages.findIndex((p) => p.uid === toUid);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const copy = [...pages];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    pages = copy;
    syncToolbar();
    grid.setItems(pages, { totalBytes: totalSourceBytes(), keepMode: true });
  }

  function deletePage(uid: string): void {
    if (isBusy) return;
    const target = pages.find((p) => p.uid === uid);
    if (target?.blobUrl) {
      URL.revokeObjectURL(target.blobUrl);
      target.blobUrl = null;
    }
    pages = pages.filter((p) => p.uid !== uid);
    syncToolbar();
    grid.setItems(pages, { totalBytes: totalSourceBytes(), keepMode: true });
  }

  async function loadPrimaryFile(file: File): Promise<void> {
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
      if (file.size > SINGLE_FILE_WARN_BYTES) {
        shell.pushAlert({
          variant: 'warning',
          title: '檔案體積較大',
          message: `「${file.name}」大小為 ${formatFileSize(file.size)}，已自動以輕量模式開啟。`,
          suggestion: '建議保持輕量模式完成排序與刪除。',
        });
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = await openPdfThumbnailSession(bytes, file.name, 'src-1', { signal });
      if (signal.aborted) {
        await opened.session.destroy();
        return;
      }

      revokePageThumbnails(pages);
      destroyAllSources();
      sourceSeq = 2;
      sources.set('src-1', { id: 'src-1', name: file.name, bytes, session: opened.session });
      primaryName = file.name;
      pages = opened.items;

      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      syncToolbar();
      grid.setItems(pages, { totalBytes: totalSourceBytes() });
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
      syncToolbar();
      grid.updateDecorations();
    }
  }

  async function insertExternalFile(file: File): Promise<void> {
    if (isBusy) return;
    abortCtrl?.abort();
    abortCtrl = new AbortController();
    const signal = abortCtrl.signal;

    isBusy = true;
    shell.clearAlerts();
    shell.progress.setVisible(true);
    shell.progress.setProgress(25, `正在讀取插入檔案「${file.name}」...`);
    syncToolbar();

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const srcId = `src-${sourceSeq++}`;
      const opened = await openPdfThumbnailSession(bytes, file.name, srcId, { signal });
      if (signal.aborted) {
        await opened.session.destroy();
        return;
      }

      sources.set(srcId, { id: srcId, name: file.name, bytes, session: opened.session });
      pages = [...pages, ...opened.items];
      shell.pushAlert({
        variant: 'success',
        title: '已插入頁面',
        message: `已從「${file.name}」加入 ${opened.items.length} 頁至清單尾端，您可自由拖曳調整位置。`,
      });
      grid.setItems(pages, { totalBytes: totalSourceBytes(), keepMode: true });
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
      syncToolbar();
      grid.updateDecorations();
    }
  }

  async function handleOrganize(): Promise<void> {
    if (isBusy || pages.length === 0) return;
    isBusy = true;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在背景重組 PDF 頁面...');
    syncToolbar();
    grid.updateDecorations();

    try {
      const res = await runOrganizeInWorker(
        Array.from(sources.values()).map((s) => ({ id: s.id, name: s.name, bytes: s.bytes })),
        pages.map((p) => ({
          sourceId: p.sourceId,
          pageIndex: p.pageIndex,
          extraRotation: p.extraRotation,
        })),
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(
        `${primaryName.replace(/\.pdf$/i, '')}_整理後.pdf`,
      );
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已完成頁面整理，輸出共 ${res.pageCount} 頁的全新 PDF 檔案。`,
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
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, primaryName);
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
      syncToolbar();
      grid.updateDecorations();
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      abortCtrl?.abort();
      grid.destroy();
      revokePageThumbnails(pages);
      pages = [];
      destroyAllSources();
      releaseResultPreviews();
    },
  };
}
