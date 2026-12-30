import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { sanitizeJpgFilename, sanitizeZipFilename } from '../lib/download';
import { parsePageRange } from '../lib/page-ranges';
import {
  SINGLE_FILE_WARN_BYTES,
  classifyPdfError,
  formatFileSize,
} from '../lib/pdf-validation';
import { inspectPdfForPreview, openPdfDocument } from '../lib/pdfjs';
import { runZipFilesInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type DpiPreset = 96 | 150 | 300;

export function renderPdfToJpgPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.pdfToJpg;
  const shell = createToolShell({
    icon: 'image-out',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let totalPages = 0;
  let firstPagePreviewUrl: string | null = null;
  let singleResultPreviewUrl: string | null = null;
  let isBusy = false;
  let cancelled = false;

  let dpi: DpiPreset = 150;
  let qualityPct = 88;
  let scope: 'all' | 'custom' = 'all';
  let customRange = '1';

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
  summary.setAttribute('data-testid', 'pdf2jpg-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  const editor = document.createElement('div');
  editor.className = 'crop-editor';

  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';
  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;
  const previewImg = document.createElement('img');
  previewImg.className = 'pdf2jpg-preview-img';
  previewImg.alt = 'PDF 首頁預覽';
  previewCol.append(previewTitle, previewImg);

  const formCol = document.createElement('div');
  formCol.className = 'crop-form-col';

  // DPI 選擇
  const dpiGroup = document.createElement('div');
  dpiGroup.className = 'field-group';
  const dpiLabel = document.createElement('label');
  dpiLabel.className = 'field-group__label';
  dpiLabel.htmlFor = 'pdf2jpg-dpi';
  dpiLabel.textContent = copy.dpiLabel;
  const dpiSelect = document.createElement('select');
  dpiSelect.id = 'pdf2jpg-dpi';
  dpiSelect.className = 'text-input';
  dpiSelect.setAttribute('data-testid', 'pdf2jpg-dpi');
  [
    { v: '96', t: '輕量（96 DPI，檔案小、速度快）' },
    { v: '150', t: '標準（150 DPI，預設建議）' },
    { v: '300', t: '高畫質（300 DPI，印刷清晰、耗較多記憶體）' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    if (o.v === '150') opt.selected = true;
    dpiSelect.append(opt);
  });
  dpiSelect.addEventListener('change', () => {
    dpi = Number(dpiSelect.value) as DpiPreset;
  });
  dpiGroup.append(dpiLabel, dpiSelect);

  // JPEG 品質
  const qualGroup = document.createElement('div');
  qualGroup.className = 'field-group';
  const qualLabel = document.createElement('label');
  qualLabel.className = 'field-group__label';
  qualLabel.htmlFor = 'pdf2jpg-quality';
  qualLabel.textContent = `JPEG 影像品質：${qualityPct}%`;
  const qualInput = document.createElement('input');
  qualInput.type = 'range';
  qualInput.id = 'pdf2jpg-quality';
  qualInput.setAttribute('data-testid', 'pdf2jpg-quality');
  qualInput.min = '50';
  qualInput.max = '100';
  qualInput.value = String(qualityPct);
  qualInput.addEventListener('input', () => {
    qualityPct = Number(qualInput.value);
    qualLabel.textContent = `JPEG 影像品質：${qualityPct}%`;
  });
  qualGroup.append(qualLabel, qualInput);

  // 頁碼範圍
  const scopeGroup = document.createElement('div');
  scopeGroup.className = 'field-group';
  const scopeLabel = document.createElement('label');
  scopeLabel.className = 'field-group__label';
  scopeLabel.htmlFor = 'pdf2jpg-scope';
  scopeLabel.textContent = copy.scopeLabel;
  const scopeSelect = document.createElement('select');
  scopeSelect.id = 'pdf2jpg-scope';
  scopeSelect.className = 'text-input';
  scopeSelect.setAttribute('data-testid', 'pdf2jpg-scope');
  [
    { v: 'all', t: '全部頁面' },
    { v: 'custom', t: '指定頁碼範圍（例如：1, 3-5）' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    scopeSelect.append(opt);
  });

  const rangeInput = document.createElement('input');
  rangeInput.type = 'text';
  rangeInput.className = 'text-input';
  rangeInput.setAttribute('data-testid', 'pdf2jpg-range');
  rangeInput.placeholder = '例如：1-2, 4';
  rangeInput.value = customRange;
  rangeInput.hidden = true;
  rangeInput.addEventListener('input', () => {
    customRange = rangeInput.value;
  });

  scopeSelect.addEventListener('change', () => {
    scope = scopeSelect.value as 'all' | 'custom';
    rangeInput.hidden = scope !== 'custom';
  });
  scopeGroup.append(scopeLabel, scopeSelect, rangeInput);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'pdf2jpg-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleConvert();
  });

  formCol.append(dpiGroup, qualGroup, scopeGroup, runBtn);
  editor.append(previewCol, formCol);
  panel.append(toolbar, editor);
  shell.workspace.append(dropzone.element, panel);

  function releaseFirstPreview(): void {
    if (firstPagePreviewUrl) {
      URL.revokeObjectURL(firstPagePreviewUrl);
      firstPagePreviewUrl = null;
    }
  }

  function releaseSingleResultPreview(): void {
    if (singleResultPreviewUrl) {
      URL.revokeObjectURL(singleResultPreviewUrl);
      singleResultPreviewUrl = null;
    }
  }

  async function loadFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    dropzone.setDisabled(true);
    shell.progress.setVisible(true);
    shell.progress.setProgress(20, `正在讀取「${file.name}」...`);

    try {
      if (file.size > SINGLE_FILE_WARN_BYTES) {
        shell.pushAlert({
          variant: 'warning',
          title: '檔案體積較大',
          message: `「${file.name}」大小為 ${formatFileSize(file.size)}，建議使用 96 或 150 DPI 並分批指定頁碼轉換。`,
          suggestion: '300 DPI 單頁畫布佔用記憶體較高，多頁大檔可分批處理。',
        });
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfForPreview(bytes, file.name);
      releaseFirstPreview();

      fileName = file.name;
      fileBytes = bytes;
      totalPages = info.pageCount;
      firstPagePreviewUrl = info.previewBlobUrl;
      if (firstPagePreviewUrl) {
        previewImg.src = firstPagePreviewUrl;
      }

      summary.textContent = `${fileName} · 共 ${totalPages} 頁 · ${formatFileSize(file.size)}`;
      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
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
      runBtn.disabled = !fileBytes;
    }
  }

  async function handleConvert(): Promise<void> {
    if (isBusy || !fileBytes) return;
    shell.clearAlerts();

    let pageNums: number[];
    if (scope === 'custom') {
      try {
        pageNums = parsePageRange(customRange, totalPages);
      } catch (err) {
        const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
        shell.pushAlert({
          variant: 'error',
          title: appErr.title,
          message: appErr.message,
          suggestion: appErr.suggestion,
        });
        return;
      }
    } else {
      pageNums = Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    isBusy = true;
    cancelled = false;
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(5, '正在開啟 PDF 渲染引擎...');
    runBtn.disabled = true;

    const baseName = fileName.replace(/\.pdf$/i, '') || 'PDF頁面';
    const scale = dpi / 72;
    const jpegQuality = Math.max(0.5, Math.min(1, qualityPct / 100));
    const renderedEntries: Array<{ name: string; bytes: Uint8Array }> = [];

    try {
      const { doc, destroy } = await openPdfDocument(fileBytes, fileName);
      try {
        for (let i = 0; i < pageNums.length; i += 1) {
          if (cancelled) return;
          const pageNum = pageNums[i];
          shell.progress.setProgress(
            Math.round(8 + ((i + 0.4) / pageNums.length) * 78),
            `正在渲染第 ${pageNum} 頁（${i + 1} / ${pageNums.length}，${dpi} DPI）...`,
          );

          const page = await doc.getPage(pageNum);
          const canvas = document.createElement('canvas');
          try {
            const viewport = page.getViewport({ scale });
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));

            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('無法建立 2D 畫布');

            // 繪製前先填滿純白底，避免 PDF 透明背景轉成 JPEG 後變黑
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvas, canvasContext: ctx, viewport }).promise;

            const blob = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob((b) => resolve(b), 'image/jpeg', jpegQuality),
            );
            if (!blob) throw new Error(`第 ${pageNum} 頁轉為 JPEG 失敗`);

            const jpgBytes = new Uint8Array(await blob.arrayBuffer());
            const padded = String(pageNum).padStart(String(totalPages).length, '0');
            renderedEntries.push({
              name: sanitizeJpgFilename(`${baseName}_第${padded}頁.jpg`),
              bytes: jpgBytes,
            });
          } finally {
            // 逐頁立刻歸零釋放 canvas 與 page 資源
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }
        }
      } finally {
        await destroy();
      }

      if (cancelled) return;

      releaseSingleResultPreview();

      if (renderedEntries.length === 1) {
        const single = renderedEntries[0];
        const copy = new Uint8Array(single.bytes.byteLength);
        copy.set(single.bytes);
        singleResultPreviewUrl = URL.createObjectURL(new Blob([copy], { type: 'image/jpeg' }));

        const downloadPanel = createDownloadPanel({
          bytes: single.bytes,
          defaultFileName: single.name,
          mimeType: 'image/jpeg',
          pageCount: 1,
          summaryText: `已將第 ${pageNums[0]} 頁轉為 ${dpi} DPI JPG 圖片（品質 ${qualityPct}%）。`,
          imagePreviewUrl: singleResultPreviewUrl,
          onReset: () => {
            releaseSingleResultPreview();
            shell.result.replaceChildren();
            shell.result.hidden = true;
            shell.workspace.hidden = false;
            shell.setActiveStep(1);
          },
        });

        shell.result.replaceChildren(downloadPanel);
      } else {
        shell.progress.setProgress(90, `正在於背景將 ${renderedEntries.length} 張 JPG 打包為 ZIP...`);
        const { zipBytes } = await runZipFilesInWorker(renderedEntries, (p) => {
          shell.progress.setProgress(Math.round(88 + p.percent * 0.12), p.label);
        });

        const zipName = sanitizeZipFilename(`${baseName}_${dpi}dpi_JPG.zip`);
        const downloadPanel = createDownloadPanel({
          bytes: zipBytes,
          defaultFileName: zipName,
          mimeType: 'application/zip',
          pageCount: renderedEntries.length,
          summaryText: `已將 ${renderedEntries.length} 頁轉為 ${dpi} DPI JPG（品質 ${qualityPct}%），並打包為 ZIP 壓縮檔。`,
          zipFileList: renderedEntries.map((e) => ({ name: e.name, byteLength: e.bytes.byteLength })),
          onReset: () => {
            shell.result.replaceChildren();
            shell.result.hidden = true;
            shell.workspace.hidden = false;
            shell.setActiveStep(1);
          },
        });

        shell.result.replaceChildren(downloadPanel);
      }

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
      cancelled = true;
      releaseFirstPreview();
      releaseSingleResultPreview();
      fileBytes = null;
    },
  };
}
