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
import { openPdfDocument, renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import { runCompressInWorker, runTargetCompressInWorker } from '../lib/qpdf-client';
import type { CompressLevel } from '../lib/qpdf-ops';
import { runImagesToPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type CompressUiMode = CompressLevel | 'target';

export function renderCompressPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.compress;
  const shell = createToolShell({
    icon: 'compress',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let mode: CompressUiMode = 'normal';
  let targetMb = 2;
  let rasterizePages = false;
  let isBusy = false;
  let cancelled = false;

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
  summary.setAttribute('data-testid', 'compress-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  // 壓縮模式：普通（預設）／強力／指定目標大小
  const levelWrap = document.createElement('div');
  levelWrap.className = 'form-stack';

  const levelLabel = document.createElement('p');
  levelLabel.className = 'field-group__label';
  levelLabel.textContent = copy.modeLabel;

  const modeGroup = document.createElement('div');
  modeGroup.className = 'segmented-group';
  modeGroup.setAttribute('role', 'radiogroup');
  modeGroup.setAttribute('aria-label', copy.modeLabel);

  const normalBtn = document.createElement('button');
  normalBtn.type = 'button';
  normalBtn.className = 'segmented-btn segmented-btn--active';
  normalBtn.setAttribute('data-testid', 'compress-level-normal');
  normalBtn.textContent = copy.normalBtn;

  const strongBtn = document.createElement('button');
  strongBtn.type = 'button';
  strongBtn.className = 'segmented-btn';
  strongBtn.setAttribute('data-testid', 'compress-level-strong');
  strongBtn.textContent = copy.strongBtn;

  const targetBtn = document.createElement('button');
  targetBtn.type = 'button';
  targetBtn.className = 'segmented-btn';
  targetBtn.setAttribute('data-testid', 'compress-level-target');
  targetBtn.textContent = copy.targetBtn;

  const modeDesc = document.createElement('p');
  modeDesc.className = 'field-group__hint';
  modeDesc.setAttribute('data-testid', 'compress-mode-desc');

  // 指定目標大小設定盒
  const targetBox = document.createElement('div');
  targetBox.className = 'edit-subpanel';
  targetBox.hidden = true;
  targetBox.setAttribute('data-testid', 'compress-target-box');

  const targetRow = document.createElement('div');
  targetRow.className = 'compress-target-row';

  const presetValues = [1, 2, 5];
  const presetBtns: Array<{ val: number; btn: HTMLButtonElement }> = [];
  for (const val of presetValues) {
    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = val === targetMb ? 'btn btn--secondary btn--sm compress-preset--active' : 'btn btn--secondary btn--sm';
    pBtn.setAttribute('data-testid', `compress-preset-${val}`);
    pBtn.textContent = `${val} MB`;
    pBtn.addEventListener('click', () => {
      targetMb = val;
      targetInput.value = String(val);
      syncTargetPresetUI();
    });
    presetBtns.push({ val, btn: pBtn });
    targetRow.append(pBtn);
  }

  const customLabel = document.createElement('label');
  customLabel.className = 'compress-target-custom';
  const customPrefix = document.createElement('span');
  customPrefix.textContent = '自訂上限';
  const targetInput = document.createElement('input');
  targetInput.type = 'number';
  targetInput.className = 'text-input text-input--sm';
  targetInput.min = '0.02';
  targetInput.max = '200';
  targetInput.step = '0.05';
  targetInput.value = String(targetMb);
  targetInput.setAttribute('data-testid', 'compress-target-mb');
  targetInput.addEventListener('input', () => {
    const parsed = Number(targetInput.value);
    if (Number.isFinite(parsed) && parsed > 0) {
      targetMb = parsed;
      syncTargetPresetUI();
    }
  });
  const customUnit = document.createElement('span');
  customUnit.textContent = 'MB';
  customLabel.append(customPrefix, targetInput, customUnit);

  targetRow.append(customLabel);
  targetBox.append(targetRow);

  function syncTargetPresetUI(): void {
    for (const item of presetBtns) {
      item.btn.classList.toggle('compress-preset--active', Math.abs(targetMb - item.val) < 0.001);
    }
  }

  function syncModeUI(): void {
    normalBtn.classList.toggle('segmented-btn--active', mode === 'normal');
    strongBtn.classList.toggle('segmented-btn--active', mode === 'strong');
    targetBtn.classList.toggle('segmented-btn--active', mode === 'target');
    targetBox.hidden = mode !== 'target';
    modeDesc.textContent =
      mode === 'normal'
        ? copy.normalDesc
        : mode === 'strong'
          ? copy.strongDesc
          : copy.targetDesc;
  }

  normalBtn.addEventListener('click', () => {
    mode = 'normal';
    syncModeUI();
  });
  strongBtn.addEventListener('click', () => {
    mode = 'strong';
    syncModeUI();
  });
  targetBtn.addEventListener('click', () => {
    mode = 'target';
    syncModeUI();
  });
  modeGroup.append(normalBtn, strongBtn, targetBtn);
  syncModeUI();
  levelWrap.append(levelLabel, modeGroup, targetBox, modeDesc);

  // 預設不勾選的整頁轉圖重壓選項（嚴格遵守未經選擇不可整頁轉圖）
  const rasterBox = document.createElement('div');
  rasterBox.className = 'flatten-box';

  const rasterLabel = document.createElement('label');
  rasterLabel.className = 'checkbox-row';
  const rasterCheck = document.createElement('input');
  rasterCheck.type = 'checkbox';
  rasterCheck.checked = false;
  rasterCheck.setAttribute('data-testid', 'compress-raster-checkbox');
  rasterCheck.addEventListener('change', () => {
    rasterizePages = rasterCheck.checked;
  });
  const rasterText = document.createElement('span');
  rasterText.textContent = copy.rasterLabel;
  rasterLabel.append(rasterCheck, rasterText);

  const rasterHint = document.createElement('p');
  rasterHint.className = 'field-group__hint';
  rasterHint.textContent = copy.rasterHint;
  rasterBox.append(rasterLabel, rasterHint);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'compress-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleCompress();
  });

  const actionBar = document.createElement('div');
  actionBar.className = 'tool-actions-bar';
  actionBar.append(runBtn);

  panel.append(toolbar, levelWrap, rasterBox, actionBar);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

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
    rasterizePages = false;
    rasterCheck.checked = false;
    summary.textContent = `${fileName} · 原始大小 ${formatFileSize(file.size)}`;
    dropzone.element.classList.add('dropzone--compact');
    panel.hidden = false;
    shell.setActiveStep(1);
  }

  async function compressByRasterizingPages(
    srcBytes: Uint8Array,
    srcName: string,
    dpi = 110,
    jpegQuality = 0.62,
    progressOffset = 8,
    progressSpan = 88,
  ): Promise<{ bytes: Uint8Array; pageCount: number }> {
    const renderedImages: Array<{ name: string; bytes: Uint8Array; mimeType: 'image/jpeg' }> = [];
    const { doc, destroy } = await openPdfDocument(srcBytes, srcName);
    const numPages = doc.numPages;

    try {
      const scale = dpi / 72;
      for (let i = 1; i <= numPages; i += 1) {
        if (cancelled) throw new Error('已取消處理');
        shell.progress.setProgress(
          Math.round(progressOffset + ((i - 0.5) / numPages) * (progressSpan * 0.72)),
          `正在重繪並壓縮第 ${i} / ${numPages} 頁影像（${dpi} DPI）...`,
        );
        const page = await doc.getPage(i);
        const canvas = document.createElement('canvas');
        try {
          const viewport = page.getViewport({ scale });
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('無法建立畫布');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', jpegQuality),
          );
          if (!blob) throw new Error('頁面影像壓縮失敗');
          renderedImages.push({
            name: `page-${i}.jpg`,
            bytes: new Uint8Array(await blob.arrayBuffer()),
            mimeType: 'image/jpeg',
          });
        } finally {
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup();
        }
      }
    } finally {
      await destroy();
    }

    const built = await runImagesToPdfInWorker(renderedImages, {
      pageSize: 'fit',
      orientation: 'auto',
      margin: 'none',
    });
    const finalized = await runCompressInWorker({ name: srcName, bytes: built.bytes }, 'normal');
    return { bytes: finalized.bytes, pageCount: numPages };
  }

  async function compressRasterToTarget(
    srcBytes: Uint8Array,
    srcName: string,
    targetBytes: number,
  ): Promise<{ bytes: Uint8Array; pageCount: number; reachedTarget: boolean }> {
    // 測試最低下限（60 DPI, quality 0.28）
    const minPass = await compressByRasterizingPages(srcBytes, srcName, 60, 0.28, 8, 22);
    if (minPass.bytes.byteLength > targetBytes) {
      return { bytes: minPass.bytes, pageCount: minPass.pageCount, reachedTarget: false };
    }

    let lo = 0;
    let hi = 1;
    let best = minPass;
    for (let step = 1; step <= 4; step += 1) {
      const mid = (lo + hi) / 2;
      const dpi = Math.round(60 + mid * (144 - 60));
      const q = Math.round((0.28 + mid * (0.82 - 0.28)) * 100) / 100;
      const attempt = await compressByRasterizingPages(
        srcBytes,
        srcName,
        dpi,
        q,
        30 + (step - 1) * 16,
        16,
      );
      if (attempt.bytes.byteLength <= targetBytes) {
        best = attempt;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return { bytes: best.bytes, pageCount: best.pageCount, reachedTarget: true };
  }

  async function handleCompress(): Promise<void> {
    if (isBusy || !fileBytes) return;

    const targetBytes = Math.round(Number(targetInput.value || targetMb) * 1024 * 1024);
    if (mode === 'target' && (!Number.isFinite(targetBytes) || targetBytes < 10 * 1024)) {
      shell.clearAlerts();
      shell.pushAlert({
        variant: 'error',
        title: '目標大小無效',
        message: '請輸入大於 0.02 MB 的目標檔案大小。',
        suggestion: '可點選 1 MB、2 MB、5 MB 快捷鈕或輸入自訂數值。',
      });
      return;
    }

    isBusy = true;
    cancelled = false;
    shell.clearAlerts();
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(6, '正在準備壓縮流程...');
    runBtn.disabled = true;

    try {
      const originalSize = fileBytes.byteLength;
      let finalBytes: Uint8Array;
      let pageCount = 0;
      let wasReduced = false;
      let reductionPercent = 0;
      let recompressedImagesCount = 0;
      let alreadyUnderTarget = false;
      let reachedTarget = true;

      if (mode === 'target' && originalSize <= targetBytes) {
        const res = await runTargetCompressInWorker(
          { name: fileName, bytes: fileBytes },
          targetBytes,
          (p) => shell.progress.setProgress(p.percent, p.label),
        );
        finalBytes = res.bytes;
        pageCount = res.pageCount;
        alreadyUnderTarget = true;
        reachedTarget = true;
      } else if (rasterizePages) {
        if (mode === 'target') {
          const rasterTarget = await compressRasterToTarget(fileBytes, fileName, targetBytes);
          pageCount = rasterTarget.pageCount;
          reachedTarget = rasterTarget.reachedTarget;
          if (rasterTarget.bytes.byteLength < originalSize) {
            finalBytes = rasterTarget.bytes;
            wasReduced = true;
            reductionPercent =
              Math.round(((originalSize - finalBytes.byteLength) / originalSize) * 1000) / 10;
          } else {
            finalBytes = fileBytes.slice();
            wasReduced = false;
          }
        } else {
          const rasterRes = await compressByRasterizingPages(fileBytes, fileName);
          pageCount = rasterRes.pageCount;
          if (rasterRes.bytes.byteLength < originalSize) {
            finalBytes = rasterRes.bytes;
            wasReduced = true;
            reductionPercent =
              Math.round(((originalSize - finalBytes.byteLength) / originalSize) * 1000) / 10;
          } else {
            finalBytes = fileBytes.slice();
            wasReduced = false;
          }
        }
      } else if (mode === 'target') {
        const res = await runTargetCompressInWorker(
          { name: fileName, bytes: fileBytes },
          targetBytes,
          (p) => shell.progress.setProgress(p.percent, p.label),
        );
        finalBytes = res.bytes;
        pageCount = res.pageCount;
        wasReduced = res.wasReduced;
        reductionPercent = res.reductionPercent;
        recompressedImagesCount = res.recompressedImagesCount;
        alreadyUnderTarget = res.alreadyUnderTarget;
        reachedTarget = res.reachedTarget;
      } else {
        const res = await runCompressInWorker(
          { name: fileName, bytes: fileBytes },
          mode,
          (p) => shell.progress.setProgress(p.percent, p.label),
        );
        finalBytes = res.bytes;
        pageCount = res.pageCount;
        wasReduced = res.wasReduced;
        reductionPercent = res.reductionPercent;
        recompressedImagesCount = res.recompressedImagesCount;
      }

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(finalBytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      // 結果區上方顯示明確的壓縮前後大小比對卡片
      const statsBanner = document.createElement('div');
      statsBanner.className = 'compress-stats';
      statsBanner.setAttribute('data-testid', 'compress-stats');

      const beforeEl = document.createElement('div');
      beforeEl.className = 'compress-stats__item';
      const beforeLbl = document.createElement('span');
      beforeLbl.className = 'compress-stats__label';
      beforeLbl.textContent = '壓縮前';
      const beforeVal = document.createElement('strong');
      beforeVal.className = 'compress-stats__value';
      beforeVal.textContent = formatFileSize(originalSize);
      beforeEl.append(beforeLbl, beforeVal);

      const arrowEl = document.createElement('span');
      arrowEl.className = 'compress-stats__arrow';
      arrowEl.textContent = '→';

      const afterEl = document.createElement('div');
      afterEl.className = 'compress-stats__item';
      const afterLbl = document.createElement('span');
      afterLbl.className = 'compress-stats__label';
      afterLbl.textContent = wasReduced ? '壓縮後' : '保留原檔';
      const afterVal = document.createElement('strong');
      afterVal.className = 'compress-stats__value';
      afterVal.textContent = formatFileSize(finalBytes.byteLength);
      afterEl.append(afterLbl, afterVal);

      const deltaBadge = document.createElement('span');
      deltaBadge.className = wasReduced
        ? 'stage-badge stage-badge--ready'
        : 'stage-badge stage-badge--planned';
      deltaBadge.textContent = alreadyUnderTarget
        ? '已小於目標大小'
        : wasReduced
          ? `減少 ${reductionPercent}%`
          : '未變小（保留原檔）';

      statsBanner.append(beforeEl, arrowEl, afterEl, deltaBadge);

      const defaultName = sanitizeOutputFilename(
        wasReduced ? `${fileName.replace(/\.pdf$/i, '')}_已壓縮.pdf` : fileName,
      );

      let summaryText: string;
      if (alreadyUnderTarget) {
        summaryText = `原檔大小（${formatFileSize(originalSize)}）本就小於您指定的目標（${formatFileSize(targetBytes)}），不需壓縮，已保留原檔。`;
      } else if (mode === 'target' && !reachedTarget) {
        summaryText = rasterizePages
          ? `整頁影像重壓最小可壓至 ${formatFileSize(finalBytes.byteLength)}，仍大於目標 ${formatFileSize(targetBytes)}。`
          : `保文字模式已壓至下限 ${formatFileSize(finalBytes.byteLength)}（文字維持可選取），仍大於目標 ${formatFileSize(targetBytes)}。`;
      } else if (mode === 'target' && reachedTarget) {
        summaryText = rasterizePages
          ? `已使用整頁影像重壓達標（${formatFileSize(finalBytes.byteLength)} ≤ 目標 ${formatFileSize(targetBytes)}，文字已轉為影像）。`
          : `已透過多輪搜尋逼近目標大小（${formatFileSize(finalBytes.byteLength)} ≤ 目標 ${formatFileSize(targetBytes)}），完整保留可選取文字。`;
      } else if (!wasReduced) {
        summaryText =
          '壓縮後的檔案體積沒有比原檔小，系統已自動為您保留原始檔案，不會強迫下載變大的版本。';
      } else if (rasterizePages) {
        summaryText = `已使用整頁影像重壓縮小 ${reductionPercent}%（${formatFileSize(originalSize)} → ${formatFileSize(finalBytes.byteLength)}；文字已轉為影像無法選取）。`;
      } else if (mode === 'strong' && recompressedImagesCount > 0) {
        summaryText = `已壓縮結構並最佳化 ${recompressedImagesCount} 張內嵌圖片，減少 ${reductionPercent}%（${formatFileSize(originalSize)} → ${formatFileSize(finalBytes.byteLength)}），文字維持可選取。`;
      } else {
        summaryText = `已完成結構與串流壓縮，減少 ${reductionPercent}%（${formatFileSize(originalSize)} → ${formatFileSize(finalBytes.byteLength)}），完整保留文字與原始畫質。`;
      }

      const resultWrapper = document.createElement('div');
      resultWrapper.className = 'form-stack';
      resultWrapper.append(statsBanner);

      if (alreadyUnderTarget) {
        const notice = createAlertBanner({
          variant: 'info',
          title: '原檔已小於目標大小，不需壓縮',
          message: `原始檔案為 ${formatFileSize(originalSize)}，已符合目標上限 ${formatFileSize(targetBytes)}。`,
        });
        notice.setAttribute('data-testid', 'compress-already-under-notice');
        resultWrapper.append(notice);
      } else if (mode === 'target' && !reachedTarget) {
        const notice = createAlertBanner({
          variant: 'warning',
          title: `無法在目前模式壓至 ${formatFileSize(targetBytes)} 以下`,
          message: `目前最小可達成體積為 ${formatFileSize(finalBytes.byteLength)}。`,
          suggestion: !rasterizePages
            ? '若您可接受文字轉為圖片，可返回勾選「改用整頁影像重壓（會失去選字）」再試壓至目標值。'
            : '已為您保留目前最小結果。',
        });
        notice.setAttribute('data-testid', 'compress-target-unreached-notice');
        resultWrapper.append(notice);
      } else if (!wasReduced) {
        const notice = createAlertBanner({
          variant: 'warning',
          title: '壓縮後沒有變小，已保留原檔',
          message: '這份 PDF 本身可能已經過高度壓縮，或內容以文字／向量為主。',
          suggestion: !rasterizePages
            ? '若您可接受文字轉為圖片，可返回勾選「改用整頁影像重壓」再試一次。'
            : '已為您保留原始檔案，不建議再進一步降低畫質。',
        });
        notice.setAttribute('data-testid', 'compress-no-reduction-notice');
        resultWrapper.append(notice);
      }

      const downloadPanel = createDownloadPanel({
        bytes: finalBytes,
        defaultFileName: defaultName,
        pageCount: pageCount || 1,
        summaryText,
        previews: resultPreviews,
        onReset: () => {
          releaseResultPreviews();
          shell.result.replaceChildren();
          shell.result.hidden = true;
          shell.workspace.hidden = false;
          shell.setActiveStep(1);
        },
      });
      resultWrapper.append(downloadPanel);

      shell.result.replaceChildren(resultWrapper);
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
      releaseResultPreviews();
      fileBytes = null;
    },
  };
}
