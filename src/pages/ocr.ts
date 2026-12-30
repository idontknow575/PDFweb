import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { triggerTextDownload } from '../lib/download';
import type { OcrLineBox, OcrPageData } from '../lib/ocr-ops';
import { parsePageRange } from '../lib/page-ranges';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import {
  inspectPdfForPreview,
  openPdfDocument,
  renderPreviewStrip,
  type PageThumbnailItem,
} from '../lib/pdfjs';
import { runOcrPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type OcrLangOption = 'chi_tra+eng' | 'eng';

const OCR_RENDER_DPI = 200;
const OCR_MAX_EDGE_PX = 3200;

function supportsWasmSimd(): boolean {
  try {
    return WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
        253, 15, 253, 98, 11,
      ]),
    );
  } catch {
    return false;
  }
}

export function renderOcrPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.ocr;
  const shell = createToolShell({
    icon: 'ocr',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let totalPages = 0;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;
  let cancelled = false;
  let activeTessWorker: { terminate: () => Promise<unknown> } | null = null;

  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      if (files[0]) void loadPdfFile(files[0]);
    },
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'ocr-summary');

  const changeFileBtn = document.createElement('button');
  changeFileBtn.type = 'button';
  changeFileBtn.className = 'btn btn--ghost btn--sm';
  changeFileBtn.textContent = UI_COPY.common.changeFile;
  changeFileBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeFileBtn);

  const formRow = document.createElement('div');
  formRow.className = 'form-grid-2';

  // 語言選擇
  const langGroup = document.createElement('label');
  langGroup.className = 'field-group';
  const langLabel = document.createElement('span');
  langLabel.className = 'field-group__label';
  langLabel.textContent = copy.langLabel;
  const langSelect = document.createElement('select');
  langSelect.className = 'text-input';
  langSelect.setAttribute('data-testid', 'ocr-lang');
  [
    { v: 'chi_tra+eng', t: '繁體中文＋英文（預設）' },
    { v: 'eng', t: '僅英文（較快）' },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    langSelect.append(o);
  });
  langGroup.append(langLabel, langSelect);

  // 頁碼範圍
  const rangeGroup = document.createElement('label');
  rangeGroup.className = 'field-group';
  const rangeLabel = document.createElement('span');
  rangeLabel.className = 'field-group__label';
  rangeLabel.textContent = copy.rangeLabel;
  const rangeInput = document.createElement('input');
  rangeInput.type = 'text';
  rangeInput.className = 'text-input';
  rangeInput.placeholder = copy.rangePlaceholder;
  rangeInput.setAttribute('data-testid', 'ocr-page-range');
  rangeGroup.append(rangeLabel, rangeInput);

  formRow.append(langGroup, rangeGroup);

  const actionRow = document.createElement('div');
  actionRow.className = 'ocr-action-row';

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'ocr-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleRunOcr();
  });

  actionRow.append(runBtn);
  panel.append(toolbar, formRow, actionRow);
  shell.workspace.append(dropzone.element, panel);

  function clearResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function resetTool(): void {
    clearResultPreviews();
    fileName = '';
    fileBytes = null;
    totalPages = 0;
    rangeInput.value = '';
    panel.hidden = true;
    dropzone.element.hidden = false;
    shell.result.hidden = true;
    shell.result.replaceChildren();
    shell.clearAlerts();
    shell.setActiveStep(0);
  }

  async function terminateActiveWorker(): Promise<void> {
    const w = activeTessWorker;
    activeTessWorker = null;
    if (w) {
      try {
        await w.terminate();
      } catch {
        // 忽略重複釋放
      }
    }
  }

  async function loadPdfFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    clearResultPreviews();

    try {
      shell.setActiveStep(0);
      shell.progress.setVisible(true);
      shell.progress.setProgress(25, `正在讀取「${file.name}」...`);

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (cancelled) return;
      const info = await inspectPdfForPreview(bytes, file.name);
      if (info.previewBlobUrl) {
        URL.revokeObjectURL(info.previewBlobUrl);
      }
      if (cancelled) return;

      fileName = file.name;
      fileBytes = bytes;
      totalPages = info.pageCount;

      summary.textContent = `${fileName} · 共 ${totalPages} 頁（${formatFileSize(bytes.byteLength)}）`;
      dropzone.element.hidden = true;
      panel.hidden = false;
      shell.setActiveStep(1);
    } catch (err) {
      if (cancelled) return;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      if (!cancelled) {
        shell.progress.setVisible(false);
      }
    }
  }

  async function handleRunOcr(): Promise<void> {
    if (!fileBytes || isBusy) return;

    let targetPages: number[];
    try {
      const rawRange = rangeInput.value.trim();
      targetPages = rawRange
        ? parsePageRange(rawRange, totalPages)
        : Array.from({ length: totalPages }, (_, i) => i + 1);
    } catch (err) {
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
      shell.clearAlerts();
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
      return;
    }

    const lang = langSelect.value as OcrLangOption;
    isBusy = true;
    cancelled = false;
    runBtn.disabled = true;
    langSelect.disabled = true;
    rangeInput.disabled = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    clearResultPreviews();

    try {
      shell.setActiveStep(2);
      shell.progress.setVisible(true);
      shell.progress.setProgress(5, '正在載入本機 OCR 引擎與語言模型...');

      // 嚴格按需載入 tesseract.js，並將 worker / core / lang 全部指向本站自託管路徑
      const tesseractMod = await import('tesseract.js');
      const createWorker = tesseractMod.createWorker ?? tesseractMod.default?.createWorker;
      const OEM = tesseractMod.OEM ?? tesseractMod.default?.OEM;

      const ocrBase = new URL('/vendor/ocr/', window.location.origin).href;
      const coreFile = supportsWasmSimd()
        ? 'tesseract-core-simd-lstm.js'
        : 'tesseract-core-lstm.js';

      let currentPageIdx = 0;
      const totalTargets = targetPages.length;

      const worker = await createWorker(lang, OEM.LSTM_ONLY, {
        workerPath: `${ocrBase}worker.min.js`,
        corePath: `${ocrBase}${coreFile}`,
        langPath: `${ocrBase}tessdata`,
        workerBlobURL: false,
        gzip: true,
        cacheMethod: 'none',
        logger: (m) => {
          if (cancelled) return;
          if (m.status === 'recognizing text' && currentPageIdx > 0) {
            const pageBase = ((currentPageIdx - 1) / totalTargets) * 76 + 12;
            const pageSpan = 76 / totalTargets;
            const pct = Math.min(89, Math.round(pageBase + (m.progress || 0) * pageSpan));
            shell.progress.setProgress(
              pct,
              `正在辨識第 ${currentPageIdx} / ${totalTargets} 頁...`,
            );
          }
        },
      });
      activeTessWorker = worker;

      if (cancelled) return;

      const ocrPages: OcrPageData[] = [];
      const plainTextSections: string[] = [];

      const { doc, destroy } = await openPdfDocument(fileBytes, fileName);
      try {
        for (let i = 0; i < totalTargets; i += 1) {
          if (cancelled) return;
          const pageNum = targetPages[i];
          currentPageIdx = i + 1;
          const basePct = Math.round(12 + (i / totalTargets) * 76);
          shell.progress.setProgress(basePct, `正在辨識第 ${currentPageIdx} / ${totalTargets} 頁...`);

          const page = await doc.getPage(pageNum);
          const canvas = document.createElement('canvas');
          let imageBytes: Uint8Array;
          let canvasW = 1;
          let canvasH = 1;
          let visualWidthPt = 595;
          let visualHeightPt = 842;

          try {
            const baseVp = page.getViewport({ scale: 1 });
            visualWidthPt = baseVp.width;
            visualHeightPt = baseVp.height;
            const scale = Math.min(
              OCR_RENDER_DPI / 72,
              OCR_MAX_EDGE_PX / Math.max(baseVp.width, baseVp.height, 1),
            );
            const vp = page.getViewport({ scale });
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            canvasW = canvas.width;
            canvasH = canvas.height;

            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('瀏覽器無法建立 2D 畫布');

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;

            const blob = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
            );
            if (!blob) throw new Error(`第 ${pageNum} 頁影像編碼失敗`);
            imageBytes = new Uint8Array(await blob.arrayBuffer());
          } finally {
            // 每頁渲染後立刻歸零釋放 canvas 與頁面快取
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }

          if (cancelled) return;

          const safeCopy = new Uint8Array(imageBytes.byteLength);
          safeCopy.set(imageBytes);
          const recBlob = new Blob([safeCopy], { type: 'image/jpeg' });
          const rec = await worker.recognize(recBlob, {}, { text: true, blocks: true });

          const lines: OcrLineBox[] = [];
          if (rec.data.blocks) {
            for (const block of rec.data.blocks) {
              for (const para of block.paragraphs ?? []) {
                for (const line of para.lines ?? []) {
                  const txt = (line.text || '').trim();
                  if (!txt) continue;
                  const bb = line.bbox;
                  lines.push({
                    text: txt,
                    x0Ratio: Math.max(0, Math.min(1, bb.x0 / canvasW)),
                    y0Ratio: Math.max(0, Math.min(1, bb.y0 / canvasH)),
                    x1Ratio: Math.max(0, Math.min(1, bb.x1 / canvasW)),
                    y1Ratio: Math.max(0, Math.min(1, bb.y1 / canvasH)),
                  });
                }
              }
            }
          }

          const pagePlain = (rec.data.text || '').trim();
          if (lines.length === 0 && pagePlain) {
            const fallbackLines = pagePlain.split(/\r?\n/).filter((l) => l.trim());
            const step = 0.8 / Math.max(1, fallbackLines.length);
            fallbackLines.forEach((txt, idx) => {
              lines.push({
                text: txt.trim(),
                x0Ratio: 0.06,
                y0Ratio: 0.08 + idx * step,
                x1Ratio: 0.94,
                y1Ratio: 0.08 + (idx + 0.8) * step,
              });
            });
          }

          ocrPages.push({
            pageNumber: pageNum,
            imageBytes,
            mimeType: 'image/jpeg',
            visualWidthPt,
            visualHeightPt,
            lines,
          });
          plainTextSections.push(
            totalTargets > 1 ? `=== 第 ${pageNum} 頁 ===\n${pagePlain}` : pagePlain,
          );
        }
      } finally {
        await destroy();
      }

      await terminateActiveWorker();
      if (cancelled) return;

      shell.progress.setProgress(90, '正在組裝雙層可搜尋 PDF...');
      const pdfResult = await runOcrPdfInWorker(
        { name: fileName, bytes: fileBytes },
        ocrPages,
        (p) => shell.progress.setProgress(Math.round(90 + p.percent * 0.07), p.label),
      );
      if (cancelled) return;

      shell.progress.setProgress(98, '正在產生結果預覽...');
      const previews = await renderPreviewStrip(pdfResult.bytes, 6, 130);
      if (cancelled) {
        for (const p of previews) URL.revokeObjectURL(p.blobUrl);
        return;
      }
      resultPreviews = previews;

      const combinedText = plainTextSections.join('\n\n').trim();
      const base = fileName.replace(/\.pdf$/i, '') || '辨識結果';

      const downloadPanel = createDownloadPanel({
        bytes: pdfResult.bytes,
        defaultFileName: sanitizeOutputFilename(`${base}_OCR可搜尋.pdf`),
        pageCount: pdfResult.pageCount,
        summaryText: `已辨識 ${pdfResult.ocrPagesCount} 頁（共 ${pdfResult.recognizedLineCount} 行文字），輸出為雙層可搜尋 PDF`,
        previews: resultPreviews,
        onReset: resetTool,
      });

      // 附加純文字複製與 .txt 下載區塊
      const textCard = document.createElement('section');
      textCard.className = 'tool-panel ocr-text-card';
      textCard.setAttribute('data-testid', 'ocr-text-panel');

      const textHeader = document.createElement('div');
      textHeader.className = 'merge-toolbar';

      const textTitle = document.createElement('p');
      textTitle.className = 'merge-toolbar__summary';
      textTitle.textContent = '辨識純文字';

      const textActions = document.createElement('div');
      textActions.className = 'merge-toolbar__actions';

      const copyFeedback = document.createElement('p');
      copyFeedback.className = 'download-panel__feedback';
      copyFeedback.setAttribute('aria-live', 'polite');

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn--secondary btn--sm';
      copyBtn.setAttribute('data-testid', 'ocr-copy-txt');
      copyBtn.textContent = '複製純文字';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(combinedText);
          copyFeedback.textContent = '已複製純文字到剪貼簿。';
        } catch {
          textArea.focus();
          textArea.select();
          copyFeedback.textContent = '已全選文字，請按 Ctrl+C 複製。';
        }
      });

      const dlTxtBtn = document.createElement('button');
      dlTxtBtn.type = 'button';
      dlTxtBtn.className = 'btn btn--primary btn--sm';
      dlTxtBtn.setAttribute('data-testid', 'ocr-download-txt');
      dlTxtBtn.textContent = '下載 .txt';
      dlTxtBtn.addEventListener('click', () => {
        const savedName = triggerTextDownload(
          combinedText,
          `${base}_OCR純文字.txt`,
          'text/plain; charset=utf-8',
        );
        copyFeedback.textContent = `已開始下載「${savedName}」。`;
      });

      textActions.append(copyBtn, dlTxtBtn);
      textHeader.append(textTitle, textActions);

      const textArea = document.createElement('textarea');
      textArea.className = 'md-source-area ocr-plain-area';
      textArea.rows = 10;
      textArea.readOnly = true;
      textArea.value = combinedText;
      textArea.setAttribute('aria-label', 'OCR 辨識純文字結果');
      textArea.setAttribute('data-testid', 'ocr-plain-text');

      textCard.append(textHeader, textArea, copyFeedback);
      shell.result.replaceChildren(downloadPanel, textCard);
      shell.result.hidden = false;
      shell.setActiveStep(3);
    } catch (err) {
      if (cancelled) return;
      const offlineMsg =
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? '目前處於離線狀態，請先連線並下載「OCR 語言包」離線元件後再試。'
          : undefined;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
      shell.pushAlert({
        variant: 'error',
        title: offlineMsg ? '尚未下載 OCR 離線元件' : appErr.title,
        message: offlineMsg ?? appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      await terminateActiveWorker();
      isBusy = false;
      if (!cancelled) {
        runBtn.disabled = false;
        langSelect.disabled = false;
        rangeInput.disabled = false;
        shell.progress.setVisible(false);
      }
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      cancelled = true;
      void terminateActiveWorker();
      clearResultPreviews();
    },
  };
}
