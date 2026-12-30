import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import {
  createPageThumbnailGrid,
  openPdfThumbnailSession,
  revokePageThumbnails,
  type PageThumbItem,
  type PdfThumbnailSession,
} from '../components/page-thumbnail-grid';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { parseSplitGroups, type SplitGroupSpec } from '../lib/page-ranges';
import {
  SINGLE_FILE_WARN_BYTES,
  classifyPdfError,
  formatFileSize,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import { runSplitInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type SplitMode = 'ranges' | 'every-page' | 'every-n';

export function renderSplitPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.split;
  const shell = createToolShell({
    icon: 'split',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let thumbs: PageThumbItem[] = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let abortCtrl: AbortController | null = null;
  let isBusy = false;
  let mode: SplitMode = 'ranges';
  let rangeText = '1-2, 3-4';
  let everyN = 2;

  let pageToGroupIdx = new Map<number, number[]>();
  let activeGroupCount = 0;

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

  const configPanel = document.createElement('section');
  configPanel.className = 'tool-panel';
  configPanel.hidden = true;

  const fileBar = document.createElement('div');
  fileBar.className = 'merge-toolbar';

  const fileSummary = document.createElement('p');
  fileSummary.className = 'merge-toolbar__summary';
  fileSummary.setAttribute('data-testid', 'split-summary');

  const changeFileBtn = document.createElement('button');
  changeFileBtn.type = 'button';
  changeFileBtn.className = 'btn btn--ghost btn--sm';
  changeFileBtn.textContent = UI_COPY.common.changeFile;
  changeFileBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  fileBar.append(fileSummary, changeFileBtn);

  const modeRow = document.createElement('div');
  modeRow.className = 'segmented-group';
  modeRow.setAttribute('role', 'radiogroup');
  modeRow.setAttribute('aria-label', '拆分模式');

  const modeDefs: Array<{ id: SplitMode; label: string }> = [
    { id: 'ranges', label: copy.modeRanges },
    { id: 'every-page', label: copy.modeEveryPage },
    { id: 'every-n', label: copy.modeEveryN },
  ];

  const modeButtons = new Map<SplitMode, HTMLButtonElement>();
  for (const def of modeDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'segmented-btn';
    btn.textContent = def.label;
    btn.setAttribute('data-testid', `split-mode-${def.id}`);
    btn.addEventListener('click', () => {
      mode = def.id;
      renderControls();
      refreshSelectionDecorations();
    });
    modeButtons.set(def.id, btn);
    modeRow.append(btn);
  }

  const rangeBox = document.createElement('div');
  rangeBox.className = 'field-group';
  const rangeLabel = document.createElement('label');
  rangeLabel.className = 'field-group__label';
  rangeLabel.htmlFor = 'split-range-input';
  rangeLabel.textContent = copy.rangeLabel;

  const rangeInput = document.createElement('input');
  rangeInput.type = 'text';
  rangeInput.id = 'split-range-input';
  rangeInput.className = 'text-input';
  rangeInput.setAttribute('data-testid', 'split-range-input');
  rangeInput.placeholder = copy.rangePlaceholder;
  rangeInput.addEventListener('input', () => {
    rangeText = rangeInput.value;
    refreshSelectionDecorations();
  });

  const rangePreviewHint = document.createElement('p');
  rangePreviewHint.className = 'field-group__hint';
  rangePreviewHint.setAttribute('data-testid', 'split-plan-hint');
  rangeBox.append(rangeLabel, rangeInput, rangePreviewHint);

  const everyNBox = document.createElement('div');
  everyNBox.className = 'field-group';
  const everyNLabel = document.createElement('label');
  everyNLabel.className = 'field-group__label';
  everyNLabel.htmlFor = 'split-every-n';
  everyNLabel.textContent = copy.everyNLabel;

  const everyNInput = document.createElement('input');
  everyNInput.type = 'number';
  everyNInput.id = 'split-every-n';
  everyNInput.className = 'text-input text-input--sm';
  everyNInput.min = '1';
  everyNInput.value = '2';
  everyNInput.addEventListener('input', () => {
    everyN = Math.max(1, Number(everyNInput.value) || 1);
    refreshSelectionDecorations();
  });
  everyNBox.append(everyNLabel, everyNInput);

  const gridContainer = document.createElement('div');
  gridContainer.className = 'thumb-grid-wrap';

  const grid = createPageThumbnailGrid(gridContainer, {
    targetWidth: 150,
    getSession: () => session ?? undefined,
    getDecoration: (item) => {
      const gList = pageToGroupIdx.get(item.pageNumber) ?? [];
      const included = gList.length > 0;
      return {
        label: `第 ${item.pageNumber} 頁`,
        badgeText: included ? `輸出 #${gList.join(',')}` : undefined,
        badgeVariant: included ? 'accent' : 'default',
        selected: included,
        dimmed: !included && activeGroupCount > 0,
      };
    },
  });

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'split-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleSplit();
  });

  const actionBar = document.createElement('div');
  actionBar.className = 'tool-actions-bar';
  actionBar.append(runBtn);

  configPanel.append(fileBar, modeRow, rangeBox, everyNBox, gridContainer, actionBar);
  shell.workspace.append(dropzone.element, configPanel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function computeGroups(): { groups: SplitGroupSpec[]; error: string | null } {
    const total = thumbs.length;
    if (total === 0) return { groups: [], error: null };

    if (mode === 'every-page') {
      const groups: SplitGroupSpec[] = [];
      for (let p = 1; p <= total; p += 1) {
        groups.push({ label: `第${String(p).padStart(2, '0')}頁`, pages: [p] });
      }
      return { groups, error: null };
    }

    if (mode === 'every-n') {
      const step = Math.max(1, Math.floor(everyN));
      const groups: SplitGroupSpec[] = [];
      for (let start = 1; start <= total; start += step) {
        const end = Math.min(total, start + step - 1);
        const pages: number[] = [];
        for (let p = start; p <= end; p += 1) pages.push(p);
        groups.push({ label: start === end ? `第${start}頁` : `${start}-${end}`, pages });
      }
      return { groups, error: null };
    }

    try {
      const groups = parseSplitGroups(rangeText, total, true);
      return { groups, error: null };
    } catch (err) {
      const msg = err instanceof PdfAppError ? `${err.title}：${err.message}` : '範圍格式無效';
      return { groups: [], error: msg };
    }
  }

  function renderControls(): void {
    for (const [id, btn] of modeButtons.entries()) {
      btn.classList.toggle('segmented-btn--active', id === mode);
    }
    rangeBox.hidden = mode !== 'ranges';
    everyNBox.hidden = mode !== 'every-n';
    runBtn.disabled = isBusy || !fileBytes || thumbs.length === 0;
  }

  function refreshSelectionDecorations(): void {
    const { groups, error } = computeGroups();
    activeGroupCount = groups.length;
    pageToGroupIdx = new Map<number, number[]>();
    groups.forEach((g, idx) => {
      for (const p of g.pages) {
        const arr = pageToGroupIdx.get(p) ?? [];
        arr.push(idx + 1);
        pageToGroupIdx.set(p, arr);
      }
    });

    if (error) {
      rangePreviewHint.textContent = error;
    } else if (groups.length === 1) {
      rangePreviewHint.textContent = `將產生 1 份 PDF（共 ${groups[0].pages.length} 頁）。`;
    } else if (groups.length > 1) {
      rangePreviewHint.textContent = `將產生 ${groups.length} 份 PDF，並自動打包為 1 個 ZIP 壓縮檔。`;
    } else {
      rangePreviewHint.textContent = '';
    }

    grid.updateDecorations();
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
      if (file.size > SINGLE_FILE_WARN_BYTES) {
        shell.pushAlert({
          variant: 'warning',
          title: '檔案體積較大',
          message: `「${file.name}」大小為 ${formatFileSize(file.size)}，系統將自動以輕量模式開啟以維持流暢。`,
          suggestion: '建議保持輕量模式，有需要再單頁預覽。',
        });
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = await openPdfThumbnailSession(bytes, file.name, 'main', { signal });
      if (signal.aborted) {
        await opened.session.destroy();
        return;
      }

      const prevSession = session;
      revokePageThumbnails(thumbs);
      session = opened.session;
      thumbs = opened.items;
      fileName = file.name;
      fileBytes = bytes;
      if (prevSession) void prevSession.destroy();

      if (thumbs.length >= 2) {
        const mid = Math.ceil(thumbs.length / 2);
        rangeText =
          mid === thumbs.length
            ? `1, ${thumbs.length}`
            : `1-${mid}, ${mid + 1}-${thumbs.length}`;
      } else {
        rangeText = '1';
      }
      rangeInput.value = rangeText;
      everyNInput.max = String(Math.max(1, thumbs.length));

      fileSummary.textContent = `${fileName} · 共 ${thumbs.length} 頁 · ${formatFileSize(file.size)}`;
      dropzone.element.classList.add('dropzone--compact');
      configPanel.hidden = false;
      shell.setActiveStep(1);
      renderControls();
      grid.setItems(thumbs, { totalBytes: file.size });
      refreshSelectionDecorations();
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
      renderControls();
    }
  }

  async function handleSplit(): Promise<void> {
    if (isBusy || !fileBytes) return;
    shell.clearAlerts();

    const { groups, error } = computeGroups();
    if (error || groups.length === 0) {
      shell.pushAlert({
        variant: 'error',
        title: copy.invalidRangeTitle,
        message: error || copy.invalidRangeFallback,
        suggestion: `請輸入介於 1 到 ${thumbs.length} 之間的頁碼，例如「1-2, 3」。`,
      });
      return;
    }

    isBusy = true;
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(5, '正在背景執行拆分...');
    renderControls();

    try {
      const res = await runSplitInWorker({ name: fileName, bytes: fileBytes }, groups, (p) => {
        shell.progress.setProgress(p.percent, p.label);
      });

      releaseResultPreviews();
      const outputBytes = res.isZip ? res.zipBytes! : res.singleBytes!;
      if (!res.isZip) {
        try {
          resultPreviews = await renderPreviewStrip(outputBytes, 6, 128);
        } catch {
          resultPreviews = [];
        }
      }

      const panel = createDownloadPanel({
        bytes: outputBytes,
        defaultFileName: res.suggestedFileName,
        mimeType: res.isZip ? 'application/zip' : 'application/pdf',
        pageCount: res.totalOutputPages,
        summaryText: res.isZip
          ? `已依您的設定將「${fileName}」拆分為 ${res.files.length} 份 PDF，並打包為單一 ZIP 壓縮檔。`
          : `已成功擷取 ${res.totalOutputPages} 頁為全新 PDF 檔案。`,
        previews: res.isZip ? undefined : resultPreviews,
        zipFileList: res.isZip ? res.files : undefined,
        onReset: () => {
          releaseResultPreviews();
          shell.result.replaceChildren();
          shell.result.hidden = true;
          shell.workspace.hidden = false;
          shell.setActiveStep(1);
        },
      });

      shell.result.replaceChildren(panel);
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
      renderControls();
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      abortCtrl?.abort();
      grid.destroy();
      revokePageThumbnails(thumbs);
      thumbs = [];
      if (session) {
        void session.destroy();
        session = null;
      }
      releaseResultPreviews();
      fileBytes = null;
    },
  };
}
