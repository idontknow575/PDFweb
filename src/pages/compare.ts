import { createAlertBanner } from '../components/alert-banner';
import { createFileDropzone } from '../components/file-dropzone';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { classifyPdfError, formatFileSize } from '../lib/pdf-validation';
import { openPdfDocument } from '../lib/pdfjs';
import { diffTextLines, type TextDiffResult } from '../lib/text-diff';
import { PdfAppError } from '../types/pdf';

type CompareMode = 'text' | 'visual';
type TextScope = 'per-page' | 'full';
type VisualLayout = 'overlay' | 'side-by-side';

interface LoadedCompareDoc {
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  pageTexts: string[];
}

export function renderComparePage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.compare;
  const shell = createToolShell({
    icon: 'compare',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let docA: LoadedCompareDoc | null = null;
  let docB: LoadedCompareDoc | null = null;
  let mode: CompareMode = 'text';
  let textScope: TextScope = 'per-page';
  let visualLayout: VisualLayout = 'overlay';
  let currentPage = 1;
  let seqA = 0;
  let seqB = 0;
  let activeLoads = 0;
  let visualSeq = 0;

  // 雙欄上傳區
  const uploadGrid = document.createElement('div');
  uploadGrid.className = 'compare-upload-grid';

  const slotA = document.createElement('div');
  slotA.className = 'compare-slot';
  const labelA = document.createElement('p');
  labelA.className = 'field-group__label';
  labelA.textContent = copy.labelA;
  const statusA = document.createElement('p');
  statusA.className = 'field-group__hint';
  statusA.setAttribute('data-testid', 'compare-status-a');
  statusA.textContent = copy.statusEmptyA;
  const dropA = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    compact: true,
    title: copy.dropA.title,
    subtitle: copy.dropA.subtitle,
    buttonText: copy.dropA.buttonText,
    onFiles: (files) => {
      if (files[0]) void loadSide('A', files[0]);
    },
  });
  dropA.input.setAttribute('data-testid', 'compare-input-a');
  slotA.append(labelA, dropA.element, statusA);

  const slotB = document.createElement('div');
  slotB.className = 'compare-slot';
  const labelB = document.createElement('p');
  labelB.className = 'field-group__label';
  labelB.textContent = copy.labelB;
  const statusB = document.createElement('p');
  statusB.className = 'field-group__hint';
  statusB.setAttribute('data-testid', 'compare-status-b');
  statusB.textContent = copy.statusEmptyB;
  const dropB = createFileDropzone({
    accept: '.pdf,application/pdf',
    multiple: false,
    compact: true,
    title: copy.dropB.title,
    subtitle: copy.dropB.subtitle,
    buttonText: copy.dropB.buttonText,
    onFiles: (files) => {
      if (files[0]) void loadSide('B', files[0]);
    },
  });
  dropB.input.setAttribute('data-testid', 'compare-input-b');
  slotB.append(labelB, dropB.element, statusB);

  uploadGrid.append(slotA, slotB);

  // 比對結果面板
  const resultPanel = document.createElement('section');
  resultPanel.className = 'tool-panel';
  resultPanel.hidden = true;
  resultPanel.setAttribute('data-testid', 'compare-panel');

  const pageMismatchWrap = document.createElement('div');
  pageMismatchWrap.setAttribute('data-testid', 'compare-page-mismatch');

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const modeTabs = document.createElement('div');
  modeTabs.className = 'segmented-group';
  const textModeBtn = document.createElement('button');
  textModeBtn.type = 'button';
  textModeBtn.className = 'segmented-btn segmented-btn--active';
  textModeBtn.setAttribute('data-testid', 'compare-mode-text');
  textModeBtn.textContent = copy.modeText;

  const visualModeBtn = document.createElement('button');
  visualModeBtn.type = 'button';
  visualModeBtn.className = 'segmented-btn';
  visualModeBtn.setAttribute('data-testid', 'compare-mode-visual');
  visualModeBtn.textContent = copy.modeVisual;
  modeTabs.append(textModeBtn, visualModeBtn);

  // 分頁控制
  const pager = document.createElement('div');
  pager.className = 'merge-toolbar__actions';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'btn btn--secondary btn--sm';
  prevBtn.setAttribute('data-testid', 'compare-prev-page');
  prevBtn.textContent = UI_COPY.common.prevPage;

  const pageChip = document.createElement('span');
  pageChip.className = 'meta-chip';
  pageChip.setAttribute('data-testid', 'compare-page-chip');

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'btn btn--secondary btn--sm';
  nextBtn.setAttribute('data-testid', 'compare-next-page');
  nextBtn.textContent = UI_COPY.common.nextPage;

  pager.append(prevBtn, pageChip, nextBtn);
  toolbar.append(modeTabs, pager);

  // 文字模式子控制列
  const textControls = document.createElement('div');
  textControls.className = 'compare-subbar';
  const scopeSelect = document.createElement('select');
  scopeSelect.className = 'text-input text-input--sm';
  scopeSelect.setAttribute('aria-label', '文字比對範圍');
  scopeSelect.setAttribute('data-testid', 'compare-text-scope');
  [
    { v: 'per-page', t: '逐頁比對' },
    { v: 'full', t: '全文合併比對' },
  ].forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.v;
    opt.textContent = o.t;
    scopeSelect.append(opt);
  });
  const textStats = document.createElement('span');
  textStats.className = 'field-group__hint';
  textStats.setAttribute('data-testid', 'compare-text-stats');
  textControls.append(scopeSelect, textStats);

  const textDiffBox = document.createElement('div');
  textDiffBox.className = 'diff-list';
  textDiffBox.setAttribute('data-testid', 'compare-text-diff');

  // 畫面差異模式子控制列
  const visualControls = document.createElement('div');
  visualControls.className = 'compare-subbar';
  visualControls.hidden = true;

  const layoutGroup = document.createElement('div');
  layoutGroup.className = 'segmented-group';
  const overlayBtn = document.createElement('button');
  overlayBtn.type = 'button';
  overlayBtn.className = 'segmented-btn segmented-btn--active';
  overlayBtn.setAttribute('data-testid', 'compare-visual-overlay');
  overlayBtn.textContent = copy.visualOverlay;

  const sideBtn = document.createElement('button');
  sideBtn.type = 'button';
  sideBtn.className = 'segmented-btn';
  sideBtn.setAttribute('data-testid', 'compare-visual-side');
  sideBtn.textContent = copy.visualSide;
  layoutGroup.append(overlayBtn, sideBtn);

  const visualStats = document.createElement('span');
  visualStats.className = 'field-group__hint';
  visualStats.setAttribute('data-testid', 'compare-visual-stats');
  visualControls.append(layoutGroup, visualStats);

  const visualBox = document.createElement('div');
  visualBox.className = 'compare-visual-box';
  visualBox.hidden = true;

  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.className = 'compare-canvas';
  overlayCanvas.setAttribute('data-testid', 'compare-overlay-canvas');

  const sideWrap = document.createElement('div');
  sideWrap.className = 'compare-side-grid';
  sideWrap.hidden = true;

  const sideColA = document.createElement('figure');
  sideColA.className = 'compare-side-card';
  const capA = document.createElement('figcaption');
  capA.textContent = '原版（A）';
  const canvasA = document.createElement('canvas');
  canvasA.className = 'compare-canvas';
  sideColA.append(capA, canvasA);

  const sideColB = document.createElement('figure');
  sideColB.className = 'compare-side-card';
  const capB = document.createElement('figcaption');
  capB.textContent = '修改版（B）';
  const canvasB = document.createElement('canvas');
  canvasB.className = 'compare-canvas';
  sideColB.append(capB, canvasB);

  sideWrap.append(sideColA, sideColB);
  visualBox.append(overlayCanvas, sideWrap);

  resultPanel.append(
    pageMismatchWrap,
    toolbar,
    textControls,
    textDiffBox,
    visualControls,
    visualBox,
  );
  shell.workspace.append(uploadGrid, resultPanel);

  function maxPages(): number {
    return Math.max(docA?.pageCount ?? 0, docB?.pageCount ?? 0);
  }

  function updatePager(): void {
    const total = maxPages();
    currentPage = Math.max(1, Math.min(Math.max(1, total), currentPage));
    const showPager = mode === 'visual' || textScope === 'per-page';
    pager.hidden = !showPager;
    pageChip.textContent = `第 ${currentPage} / ${total} 頁`;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= total;
  }

  function renderTextDiff(): void {
    if (!docA || !docB) return;
    textDiffBox.replaceChildren();

    let result: TextDiffResult;
    if (textScope === 'full') {
      result = diffTextLines(docA.pageTexts.join('\n'), docB.pageTexts.join('\n'));
    } else {
      const hasA = currentPage <= docA.pageCount;
      const hasB = currentPage <= docB.pageCount;
      if (!hasA) {
        const note = document.createElement('div');
        note.className = 'diff-row diff-row--insert';
        note.textContent = `+ 第 ${currentPage} 頁為修改版多出的頁面`;
        textDiffBox.append(note);
      } else if (!hasB) {
        const note = document.createElement('div');
        note.className = 'diff-row diff-row--delete';
        note.textContent = `- 第 ${currentPage} 頁在修改版中已刪除／缺少`;
        textDiffBox.append(note);
      }
      result = diffTextLines(
        hasA ? docA.pageTexts[currentPage - 1] : '',
        hasB ? docB.pageTexts[currentPage - 1] : '',
      );
    }

    textStats.textContent = result.hasChanges
      ? `新增 ${result.addedCount} 行 · 刪除 ${result.removedCount} 行 · 未變動 ${result.unchangedCount} 行`
      : '本範圍內文字內容完全相同，沒有差異。';

    if (result.ops.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'field-group__hint';
      empty.textContent = '此頁沒有可抽取的文字內容（可能是圖片或空白頁），可切換至「畫面差異」檢視像素變化。';
      textDiffBox.append(empty);
      return;
    }

    for (const op of result.ops) {
      const row = document.createElement('div');
      row.className = `diff-row diff-row--${op.type}`;
      const prefix = op.type === 'insert' ? '+ ' : op.type === 'delete' ? '- ' : '  ';
      row.textContent = `${prefix}${op.text}`;
      textDiffBox.append(row);
    }
  }

  async function renderPageToOffscreen(
    bytes: Uint8Array,
    name: string,
    pageNum: number,
    targetWidth = 600,
  ): Promise<HTMLCanvasElement> {
    const { doc, destroy } = await openPdfDocument(bytes, name);
    try {
      const page = await doc.getPage(pageNum);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(2, Math.max(0.4, targetWidth / Math.max(1, baseVp.width)));
        const vp = page.getViewport({ scale });
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
        return c;
      } finally {
        page.cleanup();
      }
    } finally {
      await destroy();
    }
  }

  async function renderVisualDiff(): Promise<void> {
    if (!docA || !docB) return;
    const token = ++visualSeq;
    visualStats.textContent = `正在渲染並比對第 ${currentPage} 頁像素...`;

    const hasA = currentPage <= docA.pageCount;
    const hasB = currentPage <= docB.pageCount;

    let offA: HTMLCanvasElement | null = null;
    let offB: HTMLCanvasElement | null = null;

    try {
      if (hasA) offA = await renderPageToOffscreen(docA.bytes, docA.name, currentPage, 560);
      if (token !== visualSeq) return;
      if (hasB) offB = await renderPageToOffscreen(docB.bytes, docB.name, currentPage, 560);
      if (token !== visualSeq) return;

      const w = Math.max(offA?.width ?? 1, offB?.width ?? 1);
      const h = Math.max(offA?.height ?? 1, offB?.height ?? 1);

      // 準備同尺寸比對畫布 A 與 B
      canvasA.width = w;
      canvasA.height = h;
      const ctxA = canvasA.getContext('2d')!;
      ctxA.fillStyle = '#f3f1ec';
      ctxA.fillRect(0, 0, w, h);
      if (offA) {
        ctxA.drawImage(offA, 0, 0);
      } else {
        ctxA.fillStyle = '#6c7985';
        ctxA.font = '600 18px sans-serif';
        ctxA.fillText('（原版無此頁）', 24, 48);
      }

      canvasB.width = w;
      canvasB.height = h;
      const ctxB = canvasB.getContext('2d')!;
      ctxB.fillStyle = '#f3f1ec';
      ctxB.fillRect(0, 0, w, h);
      if (offB) {
        ctxB.drawImage(offB, 0, 0);
      } else {
        ctxB.fillStyle = '#6c7985';
        ctxB.font = '600 18px sans-serif';
        ctxB.fillText('（修改版無此頁）', 24, 48);
      }

      const dataA = ctxA.getImageData(0, 0, w, h).data;
      const dataB = ctxB.getImageData(0, 0, w, h).data;

      overlayCanvas.width = w;
      overlayCanvas.height = h;
      const ctxO = overlayCanvas.getContext('2d')!;
      const outImg = ctxO.createImageData(w, h);
      const out = outImg.data;

      let diffPixels = 0;
      const totalPixels = w * h;
      const THRESHOLD = 36;

      for (let i = 0; i < out.length; i += 4) {
        const dr = Math.abs(dataA[i] - dataB[i]);
        const dg = Math.abs(dataA[i + 1] - dataB[i + 1]);
        const db = Math.abs(dataA[i + 2] - dataB[i + 2]);
        if (dr + dg + db > THRESHOLD) {
          diffPixels += 1;
          // 醒目朱紅標示差異像素（若原版較深表示被移除則偏藍紫，修改版較深表示新增則偏紅）
          const lumA = dataA[i] + dataA[i + 1] + dataA[i + 2];
          const lumB = dataB[i] + dataB[i + 1] + dataB[i + 2];
          if (lumB < lumA) {
            // 新增／變深：鮮紅
            out[i] = 220;
            out[i + 1] = 38;
            out[i + 2] = 38;
            out[i + 3] = 255;
          } else {
            // 刪除／變淺：亮藍
            out[i] = 29;
            out[i + 1] = 78;
            out[i + 2] = 216;
            out[i + 3] = 255;
          }
        } else {
          // 相同處降飽和淡化作為背景參照
          const gray = Math.round(0.299 * dataB[i] + 0.587 * dataB[i + 1] + 0.114 * dataB[i + 2]);
          const muted = Math.round(gray * 0.35 + 255 * 0.65);
          out[i] = muted;
          out[i + 1] = muted;
          out[i + 2] = muted;
          out[i + 3] = 255;
        }
      }

      ctxO.putImageData(outImg, 0, 0);
      const pct = ((diffPixels / Math.max(1, totalPixels)) * 100).toFixed(2);
      if (!hasA) {
        visualStats.textContent = `第 ${currentPage} 頁僅存在於修改版（新增頁面）`;
      } else if (!hasB) {
        visualStats.textContent = `第 ${currentPage} 頁在修改版中缺少（已刪除頁面）`;
      } else if (diffPixels === 0) {
        visualStats.textContent = `第 ${currentPage} 頁畫面完全一致（0% 差異像素）`;
      } else {
        visualStats.textContent = `第 ${currentPage} 頁偵測到 ${diffPixels.toLocaleString()} 個差異像素（約 ${pct}%；紅色為新增、藍色為移除）`;
      }
    } finally {
      if (offA) {
        offA.width = 0;
        offA.height = 0;
      }
      if (offB) {
        offB.width = 0;
        offB.height = 0;
      }
    }
  }

  function refreshView(): void {
    if (!docA || !docB) return;
    resultPanel.hidden = false;
    shell.setActiveStep(2);

    pageMismatchWrap.replaceChildren();
    if (docA.pageCount !== docB.pageCount) {
      const diff = docB.pageCount - docA.pageCount;
      pageMismatchWrap.append(
        createAlertBanner({
          variant: 'warning',
          title: '兩份 PDF 頁數不一致',
          message:
            diff > 0
              ? `原版共 ${docA.pageCount} 頁，修改版共 ${docB.pageCount} 頁（修改版多出 ${diff} 頁：第 ${docA.pageCount + 1}–${docB.pageCount} 頁）。`
              : `原版共 ${docA.pageCount} 頁，修改版共 ${docB.pageCount} 頁（修改版缺少 ${-diff} 頁：第 ${docB.pageCount + 1}–${docA.pageCount} 頁）。`,
        }),
      );
    }

    textModeBtn.classList.toggle('segmented-btn--active', mode === 'text');
    visualModeBtn.classList.toggle('segmented-btn--active', mode === 'visual');
    textControls.hidden = mode !== 'text';
    textDiffBox.hidden = mode !== 'text';
    visualControls.hidden = mode !== 'visual';
    visualBox.hidden = mode !== 'visual';

    overlayBtn.classList.toggle('segmented-btn--active', visualLayout === 'overlay');
    sideBtn.classList.toggle('segmented-btn--active', visualLayout === 'side-by-side');
    overlayCanvas.hidden = visualLayout !== 'overlay';
    sideWrap.hidden = visualLayout !== 'side-by-side';

    updatePager();
    if (mode === 'text') {
      renderTextDiff();
    } else {
      void renderVisualDiff();
    }
  }

  textModeBtn.addEventListener('click', () => {
    mode = 'text';
    refreshView();
  });
  visualModeBtn.addEventListener('click', () => {
    mode = 'visual';
    refreshView();
  });
  scopeSelect.addEventListener('change', () => {
    textScope = scopeSelect.value as TextScope;
    refreshView();
  });
  overlayBtn.addEventListener('click', () => {
    visualLayout = 'overlay';
    refreshView();
  });
  sideBtn.addEventListener('click', () => {
    visualLayout = 'side-by-side';
    refreshView();
  });
  prevBtn.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage -= 1;
      refreshView();
    }
  });
  nextBtn.addEventListener('click', () => {
    if (currentPage < maxPages()) {
      currentPage += 1;
      refreshView();
    }
  });

  async function extractPerPageText(bytes: Uint8Array, name: string): Promise<{
    pageCount: number;
    pageTexts: string[];
  }> {
    const { doc, destroy } = await openPdfDocument(bytes, name);
    const pageTexts: string[] = [];
    try {
      const total = doc.numPages;
      for (let i = 1; i <= total; i += 1) {
        const page = await doc.getPage(i);
        try {
          const tc = await page.getTextContent();
          const lines: string[] = [];
          let current = '';
          for (const item of tc.items) {
            if (!('str' in item)) continue;
            current += item.str;
            if (item.hasEOL) {
              if (current.trim()) lines.push(current.trim());
              current = '';
            }
          }
          if (current.trim()) lines.push(current.trim());
          pageTexts.push(lines.join('\n'));
        } finally {
          page.cleanup();
        }
      }
      return { pageCount: total, pageTexts };
    } finally {
      await destroy();
    }
  }

  async function loadSide(side: 'A' | 'B', file: File): Promise<void> {
    const mySeq = side === 'A' ? ++seqA : ++seqB;
    activeLoads += 1;
    shell.clearAlerts();
    shell.progress.setVisible(true);
    shell.progress.setProgress(25, `正在讀取${side === 'A' ? '原版' : '修改版'}「${file.name}」...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extracted = await extractPerPageText(bytes, file.name);
      if ((side === 'A' && mySeq !== seqA) || (side === 'B' && mySeq !== seqB)) {
        return;
      }
      const loaded: LoadedCompareDoc = {
        name: file.name,
        bytes,
        pageCount: extracted.pageCount,
        pageTexts: extracted.pageTexts,
      };
      if (side === 'A') {
        docA = loaded;
        statusA.textContent = `已載入：${file.name} · 共 ${loaded.pageCount} 頁 · ${formatFileSize(file.size)}`;
      } else {
        docB = loaded;
        statusB.textContent = `已載入：${file.name} · 共 ${loaded.pageCount} 頁 · ${formatFileSize(file.size)}`;
      }

      if (docA && docB) {
        currentPage = 1;
        refreshView();
      } else {
        shell.setActiveStep(1);
      }
    } catch (err) {
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, file.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      activeLoads = Math.max(0, activeLoads - 1);
      if (activeLoads === 0) {
        shell.progress.setVisible(false);
      }
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      visualSeq += 1;
      overlayCanvas.width = 0;
      overlayCanvas.height = 0;
      canvasA.width = 0;
      canvasA.height = 0;
      canvasB.width = 0;
      canvasB.height = 0;
      docA = null;
      docB = null;
    },
  };
}
