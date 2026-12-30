import { createAlertBanner } from '../components/alert-banner';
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
import { formatCalendarDate } from '../lib/date-format';
import { detectSupportedImageMime, normalizeImageForPdf } from '../lib/image-processing';
import {
  classifyPdfError,
  formatFileSize,
  hasPdfHeader,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import { runTargetCompressInWorker } from '../lib/qpdf-client';
import type {
  PacketImageSource,
  PacketPaperMode,
  PacketPdfSource,
  PacketPlanItem,
} from '../lib/stage5b-ops';
import { runPacketPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

interface PacketItemMeta {
  kind: 'pdf' | 'image';
}

export function renderPacketPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.packet;
  const shell = createToolShell({
    icon: 'packet',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  const pdfSources: PacketPdfSource[] = [];
  const imageSources: PacketImageSource[] = [];
  const sessions = new Map<string, PdfThumbnailSession>();
  const sourceKindById = new Map<string, PacketItemMeta>();
  const imageBlobUrls = new Set<string>();
  let items: PageThumbItem[] = [];
  let resultPreviews: PageThumbnailItem[] = [];
  let paperMode: PacketPaperMode = 'a4';
  let compressTargetMb = 2;
  let sourceSeq = 1;
  let imgThumbSeq = 1;
  let isBusy = false;
  let disposed = false;

  const dropzone = createFileDropzone({
    accept: '.pdf,application/pdf,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp',
    multiple: true,
    title: copy.dropzone.title,
    subtitle: copy.dropzone.subtitle,
    buttonText: copy.dropzone.buttonText,
    onFiles: (files) => {
      if (files.length > 0) void appendFiles(files);
    },
  });

  const panel = document.createElement('section');
  panel.className = 'tool-panel';
  panel.hidden = true;

  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'packet-summary');

  const toolActions = document.createElement('div');
  toolActions.className = 'merge-toolbar__actions';

  const addMoreBtn = document.createElement('button');
  addMoreBtn.type = 'button';
  addMoreBtn.className = 'btn btn--secondary btn--sm';
  addMoreBtn.setAttribute('data-testid', 'packet-add-more');
  addMoreBtn.textContent = copy.addMoreBtn;
  addMoreBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn btn--ghost btn--sm';
  clearBtn.textContent = UI_COPY.common.clearList;
  clearBtn.addEventListener('click', () => {
    if (!isBusy) clearAll();
  });

  toolActions.append(addMoreBtn, clearBtn);
  toolbar.append(summary, toolActions);

  const gridContainer = document.createElement('div');
  gridContainer.className = 'thumb-grid-wrap';

  function totalSourceBytes(): number {
    let total = 0;
    for (const s of pdfSources) total += s.bytes.byteLength;
    for (const s of imageSources) total += s.bytes.byteLength;
    return total;
  }

  function moveItem(index: number, delta: number): void {
    if (isBusy) return;
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = items.slice();
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    items = next;
    grid.setItems(items, { totalBytes: totalSourceBytes(), keepMode: true });
    updateSummary();
  }

  function reorderByUid(fromUid: string, toUid: string): void {
    if (isBusy) return;
    const fromIdx = items.findIndex((it) => it.uid === fromUid);
    const toIdx = items.findIndex((it) => it.uid === toUid);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const next = items.slice();
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    items = next;
    grid.setItems(items, { totalBytes: totalSourceBytes(), keepMode: true });
    updateSummary();
  }

  function rotateItem(uid: string): void {
    if (isBusy) return;
    const target = items.find((it) => it.uid === uid);
    if (!target) return;
    target.extraRotation = (target.extraRotation + 90) % 360;
    grid.updateDecorations();
  }

  function deleteItem(uid: string): void {
    if (isBusy) return;
    const idx = items.findIndex((it) => it.uid === uid);
    if (idx === -1) return;
    const [removed] = items.splice(idx, 1);
    if (removed.blobUrl) {
      URL.revokeObjectURL(removed.blobUrl);
      imageBlobUrls.delete(removed.blobUrl);
      removed.blobUrl = null;
    }
    grid.setItems(items, { totalBytes: totalSourceBytes(), keepMode: true });
    updateSummary();
  }

  const grid = createPageThumbnailGrid(gridContainer, {
    targetWidth: 150,
    draggable: true,
    emptyText: copy.emptyText,
    getSession: (sourceId) => sessions.get(sourceId),
    onReorder: (fromUid, toUid) => reorderByUid(fromUid, toUid),
    getDecoration: (item, index, total) => {
      const isImg = sourceKindById.get(item.sourceId)?.kind === 'image';
      const actions = document.createElement('div');
      actions.className = 'thumb-card__btn-row';

      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.className = 'icon-btn icon-btn--xs';
      leftBtn.title = '前移一頁';
      leftBtn.setAttribute('aria-label', `將第 ${index + 1} 項前移`);
      leftBtn.setAttribute('data-testid', `packet-left-${index}`);
      leftBtn.disabled = isBusy || index === 0;
      leftBtn.append(createIcon('left', 'icon icon--xs'));
      leftBtn.addEventListener('click', () => moveItem(index, -1));

      const rightBtn = document.createElement('button');
      rightBtn.type = 'button';
      rightBtn.className = 'icon-btn icon-btn--xs';
      rightBtn.title = '後移一頁';
      rightBtn.setAttribute('aria-label', `將第 ${index + 1} 項後移`);
      rightBtn.setAttribute('data-testid', `packet-right-${index}`);
      rightBtn.disabled = isBusy || index === total - 1;
      rightBtn.append(createIcon('right', 'icon icon--xs'));
      rightBtn.addEventListener('click', () => moveItem(index, 1));

      const rotBtn = document.createElement('button');
      rotBtn.type = 'button';
      rotBtn.className = 'icon-btn icon-btn--xs';
      rotBtn.title = '向右旋轉 90°';
      rotBtn.setAttribute('aria-label', `將第 ${index + 1} 項右轉 90 度`);
      rotBtn.setAttribute('data-testid', `packet-rot-${index}`);
      rotBtn.disabled = isBusy;
      rotBtn.append(createIcon('rotate', 'icon icon--xs'));
      rotBtn.addEventListener('click', () => rotateItem(item.uid));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn icon-btn--xs icon-btn--danger';
      delBtn.title = '刪除此頁';
      delBtn.setAttribute('aria-label', `刪除第 ${index + 1} 項`);
      delBtn.setAttribute('data-testid', `packet-del-${index}`);
      delBtn.disabled = isBusy;
      delBtn.append(createIcon('trash', 'icon icon--xs'));
      delBtn.addEventListener('click', () => deleteItem(item.uid));

      actions.append(leftBtn, rightBtn, rotBtn, delBtn);

      const rotTag = item.extraRotation ? ` · +${item.extraRotation}°` : '';
      return {
        label: isImg
          ? `第 ${index + 1} 頁（圖：${item.sourceName}${rotTag}）`
          : `第 ${index + 1} 頁（${item.sourceName} P.${item.pageNumber}${rotTag}）`,
        badgeText: isImg ? '圖片' : item.extraRotation ? `+${item.extraRotation}°` : undefined,
        badgeVariant: isImg ? 'accent' : 'default',
        actions,
      };
    },
  });

  // 輸出設定區塊
  const settingsBox = document.createElement('div');
  settingsBox.className = 'form-stack';

  // 紙張統一設定
  const paperGroup = document.createElement('div');
  paperGroup.className = 'field-group';
  const paperLabel = document.createElement('span');
  paperLabel.className = 'field-group__label';
  paperLabel.textContent = copy.paperLabel;
  const paperSeg = document.createElement('div');
  paperSeg.className = 'segmented-group';

  const paperA4Btn = document.createElement('button');
  paperA4Btn.type = 'button';
  paperA4Btn.className = 'segmented-btn segmented-btn--active';
  paperA4Btn.setAttribute('data-testid', 'packet-paper-a4');
  paperA4Btn.textContent = copy.paperA4Btn;

  const paperOrigBtn = document.createElement('button');
  paperOrigBtn.type = 'button';
  paperOrigBtn.className = 'segmented-btn';
  paperOrigBtn.setAttribute('data-testid', 'packet-paper-original');
  paperOrigBtn.textContent = copy.paperOrigBtn;

  paperA4Btn.addEventListener('click', () => {
    paperMode = 'a4';
    paperA4Btn.classList.add('segmented-btn--active');
    paperOrigBtn.classList.remove('segmented-btn--active');
  });
  paperOrigBtn.addEventListener('click', () => {
    paperMode = 'original';
    paperOrigBtn.classList.add('segmented-btn--active');
    paperA4Btn.classList.remove('segmented-btn--active');
  });
  paperSeg.append(paperA4Btn, paperOrigBtn);
  paperGroup.append(paperLabel, paperSeg);

  // 檔名設定（支援插入民國年日期）
  const nameGroup = document.createElement('div');
  nameGroup.className = 'field-group';
  const nameLabel = document.createElement('label');
  nameLabel.className = 'field-group__label';
  nameLabel.htmlFor = 'packet-filename-input';
  nameLabel.textContent = copy.filenameLabel;
  const nameRow = document.createElement('div');
  nameRow.className = 'inline-shortcut-row';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'packet-filename-input';
  nameInput.className = 'text-input';
  nameInput.value = copy.filenameDefault;
  nameInput.setAttribute('data-testid', 'packet-filename-input');

  const insertRocBtn = document.createElement('button');
  insertRocBtn.type = 'button';
  insertRocBtn.className = 'btn btn--secondary btn--sm';
  insertRocBtn.setAttribute('data-testid', 'packet-insert-roc-date');
  insertRocBtn.textContent = copy.insertRocDateBtn;
  insertRocBtn.addEventListener('click', () => {
    const tag = formatCalendarDate('roc-short').replace(/\//g, '');
    const cur = nameInput.value.trim().replace(/\.pdf$/i, '');
    nameInput.value = cur ? `${cur}_${tag}` : `送件資料包_${tag}`;
  });
  nameRow.append(nameInput, insertRocBtn);
  nameGroup.append(nameLabel, nameRow);

  // 選用壓縮至指定大小（直接複用 5A 目標壓縮流程）
  const compressBox = document.createElement('div');
  compressBox.className = 'flatten-box';

  const compressCheckLabel = document.createElement('label');
  compressCheckLabel.className = 'checkbox-row';
  const compressCheck = document.createElement('input');
  compressCheck.type = 'checkbox';
  compressCheck.checked = false;
  compressCheck.setAttribute('data-testid', 'packet-compress-check');
  const compressSpan = document.createElement('span');
  compressSpan.textContent = copy.compressCheckLabel;
  compressCheckLabel.append(compressCheck, compressSpan);

  const compressTargetRow = document.createElement('div');
  compressTargetRow.className = 'compress-target-row';
  compressTargetRow.hidden = true;

  const presetBtns: Array<{ val: number; btn: HTMLButtonElement }> = [];
  for (const val of [1, 2, 5]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className =
      val === compressTargetMb
        ? 'btn btn--secondary btn--sm compress-preset--active'
        : 'btn btn--secondary btn--sm';
    b.setAttribute('data-testid', `packet-preset-${val}mb`);
    b.textContent = `${val} MB`;
    b.addEventListener('click', () => {
      compressTargetMb = val;
      targetMbInput.value = String(val);
      presetBtns.forEach((p) => p.btn.classList.toggle('compress-preset--active', p.val === val));
    });
    presetBtns.push({ val, btn: b });
    compressTargetRow.append(b);
  }

  const targetCustomLabel = document.createElement('label');
  targetCustomLabel.className = 'compress-target-custom';
  const targetMbInput = document.createElement('input');
  targetMbInput.type = 'number';
  targetMbInput.className = 'text-input text-input--sm';
  targetMbInput.min = '0.02';
  targetMbInput.max = '200';
  targetMbInput.step = '0.05';
  targetMbInput.value = String(compressTargetMb);
  targetMbInput.setAttribute('data-testid', 'packet-target-mb');
  targetMbInput.addEventListener('input', () => {
    const v = Number(targetMbInput.value);
    if (Number.isFinite(v) && v > 0) {
      compressTargetMb = v;
      presetBtns.forEach((p) =>
        p.btn.classList.toggle('compress-preset--active', Math.abs(p.val - v) < 0.001),
      );
    }
  });
  targetCustomLabel.append(document.createTextNode('自訂'), targetMbInput, document.createTextNode('MB'));
  compressTargetRow.append(targetCustomLabel);

  compressCheck.addEventListener('change', () => {
    compressTargetRow.hidden = !compressCheck.checked;
  });
  compressBox.append(compressCheckLabel, compressTargetRow);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'packet-run-btn');
  runBtn.disabled = true;
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleExportPacket();
  });

  settingsBox.append(paperGroup, nameGroup, compressBox, runBtn);
  panel.append(toolbar, gridContainer, settingsBox);
  shell.workspace.append(dropzone.element, panel);

  function updateSummary(): void {
    const total = items.length;
    const imgCount = items.filter((it) => sourceKindById.get(it.sourceId)?.kind === 'image').length;
    const pdfCount = total - imgCount;
    summary.textContent = `共 ${total} 頁（PDF ${pdfCount} 頁 · 圖片 ${imgCount} 張）`;
    runBtn.disabled = isBusy || total === 0;
    panel.hidden = total === 0;
  }

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function clearAll(): void {
    revokePageThumbnails(items);
    items = [];
    for (const url of imageBlobUrls) URL.revokeObjectURL(url);
    imageBlobUrls.clear();
    for (const s of sessions.values()) void s.destroy();
    sessions.clear();
    pdfSources.length = 0;
    imageSources.length = 0;
    sourceKindById.clear();
    grid.setItems([], { totalBytes: 0 });
    dropzone.element.classList.remove('dropzone--compact');
    shell.result.hidden = true;
    shell.result.replaceChildren();
    shell.workspace.hidden = false;
    shell.setActiveStep(0);
    updateSummary();
  }

  async function appendFiles(files: File[]): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    runBtn.disabled = true;
    shell.clearAlerts();
    shell.progress.setVisible(true);
    shell.progress.setProgress(15, `正在匯入 ${files.length} 個檔案...`);

    try {
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        shell.progress.setProgress(
          Math.round(15 + ((i + 0.5) / files.length) * 75),
          `正在讀取「${f.name}」(${i + 1} / ${files.length})...`,
        );

        const rawBytes = new Uint8Array(await f.arrayBuffer());
        if (disposed) return;
        const srcId = `pkt-src-${sourceSeq++}`;

        if (hasPdfHeader(rawBytes)) {
          const opened = await openPdfThumbnailSession(rawBytes, f.name, srcId);
          if (disposed) {
            void opened.session.destroy();
            return;
          }
          sessions.set(srcId, opened.session);
          pdfSources.push({ id: srcId, name: f.name, bytes: rawBytes });
          sourceKindById.set(srcId, { kind: 'pdf' });
          items = [...items, ...opened.items];
        } else if (detectSupportedImageMime(rawBytes)) {
          const norm = await normalizeImageForPdf(f);
          if (disposed) {
            URL.revokeObjectURL(norm.previewBlobUrl);
            return;
          }
          imageBlobUrls.add(norm.previewBlobUrl);
          imageSources.push({
            id: srcId,
            name: f.name,
            bytes: norm.bytes,
            mimeType: norm.mimeType,
          });
          sourceKindById.set(srcId, { kind: 'image' });
          items = [
            ...items,
            {
              uid: `pkt-img-${imgThumbSeq++}`,
              sourceId: srcId,
              sourceName: f.name,
              pageIndex: 0,
              pageNumber: 1,
              baseRotation: 0,
              extraRotation: 0,
              widthPt: Math.round(norm.width * 0.75),
              heightPt: Math.round(norm.height * 0.75),
              blobUrl: norm.previewBlobUrl,
            },
          ];
        } else {
          shell.pushAlert({
            variant: 'error',
            title: copy.unsupportedFileTitle,
            message: `「${f.name}」不是有效的 PDF、JPG、PNG 或 WebP 檔案。`,
            suggestion: copy.unsupportedFileSuggestion,
          });
        }
      }

      if (items.length > 0) {
        dropzone.element.classList.add('dropzone--compact');
        grid.setItems(items, { totalBytes: totalSourceBytes() });
        shell.setActiveStep(1);
      }
    } catch (err) {
      if (disposed) return;
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      if (!disposed) {
        shell.progress.setVisible(false);
        updateSummary();
        grid.updateDecorations();
      }
    }
  }

  async function handleExportPacket(): Promise<void> {
    if (isBusy || items.length === 0) return;

    let validatedTargetBytes = 0;
    if (compressCheck.checked) {
      const rawStr = targetMbInput.value.trim();
      const rawMb = rawStr === '' ? NaN : Number(rawStr);
      validatedTargetBytes = Math.round(rawMb * 1024 * 1024);
      if (!Number.isFinite(rawMb) || rawMb <= 0 || validatedTargetBytes < 20 * 1024) {
        shell.clearAlerts();
        shell.pushAlert({
          variant: 'error',
          title: '目標大小格式不正確',
          message: '請輸入大於 0 且至少 0.02 MB 的有效目標大小（不可輸入 0、負數或非數字）。',
          suggestion: '可點選 1 MB / 2 MB / 5 MB 快捷鈕，或輸入如 0.5、1.5 等正數。',
        });
        return;
      }
    }

    isBusy = true;
    runBtn.disabled = true;
    grid.updateDecorations();
    shell.clearAlerts();
    releaseResultPreviews();

    try {
      shell.setActiveStep(2);
      shell.progress.setVisible(true);
      shell.progress.setProgress(8, '正在組裝送件包 PDF...');

      const plan: PacketPlanItem[] = items.map((it) => {
        const meta = sourceKindById.get(it.sourceId);
        if (meta?.kind === 'image') {
          return { kind: 'image', sourceId: it.sourceId, extraRotation: it.extraRotation };
        }
        return {
          kind: 'pdf',
          sourceId: it.sourceId,
          pageIndex: it.pageIndex,
          extraRotation: it.extraRotation,
        };
      });

      const built = await runPacketPdfInWorker(pdfSources, imageSources, plan, paperMode, (p) =>
        shell.progress.setProgress(
          compressCheck.checked ? Math.round(p.percent * 0.5) : Math.round(p.percent * 0.92),
          p.label,
        ),
      );
      if (disposed) return;

      let finalBytes = built.bytes;
      let extraNote = '';
      let targetUnreachedBanner: HTMLElement | null = null;

      if (compressCheck.checked) {
        const targetBytes = validatedTargetBytes;
        const compressed = await runTargetCompressInWorker(
          { name: `${nameInput.value.trim() || '送件資料包'}.pdf`, bytes: built.bytes },
          targetBytes,
          (p) => shell.progress.setProgress(Math.round(50 + p.percent * 0.44), p.label),
        );
        if (disposed) return;
        finalBytes = compressed.bytes;
        if (compressed.alreadyUnderTarget) {
          extraNote = `（原檔 ${formatFileSize(built.bytes.byteLength)} 已小於目標 ${formatFileSize(targetBytes)}）`;
        } else if (compressed.reachedTarget) {
          extraNote = `（已壓縮 ${formatFileSize(built.bytes.byteLength)} → ${formatFileSize(finalBytes.byteLength)}，符合目標）`;
        } else {
          extraNote = `（保文字模式最小壓至 ${formatFileSize(finalBytes.byteLength)}）`;
          targetUnreachedBanner = createAlertBanner({
            variant: 'warning',
            title: `保文字模式最小可壓至 ${formatFileSize(finalBytes.byteLength)}`,
            message: `仍大於設定目標 ${formatFileSize(targetBytes)}，已保留目前最小且文字可選取版本。`,
          });
        }
      }

      shell.progress.setProgress(96, '正在產生送件包結果預覽...');
      const previews = await renderPreviewStrip(finalBytes, 6, 128);
      if (disposed) {
        for (const p of previews) URL.revokeObjectURL(p.blobUrl);
        return;
      }
      resultPreviews = previews;

      const defaultName = sanitizeOutputFilename(`${nameInput.value.trim() || '送件資料包'}.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: finalBytes,
        defaultFileName: defaultName,
        pageCount: built.pageCount,
        summaryText: `已整理完成共 ${built.pageCount} 頁（${paperMode === 'a4' ? '統一 A4 頁面' : '保留原尺寸'}，${formatFileSize(finalBytes.byteLength)}）${extraNote}`,
        previews: resultPreviews,
        onReset: () => {
          releaseResultPreviews();
          compressCheck.checked = false;
          compressTargetRow.hidden = true;
          compressTargetMb = 2;
          targetMbInput.value = '2';
          presetBtns.forEach((p) => p.btn.classList.toggle('compress-preset--active', p.val === 2));
          nameInput.value = copy.filenameDefault;
          clearAll();
        },
      });

      const wrapper = document.createElement('div');
      wrapper.className = 'form-stack';
      if (targetUnreachedBanner) wrapper.append(targetUnreachedBanner);
      wrapper.append(downloadPanel);

      shell.result.replaceChildren(wrapper);
      shell.workspace.hidden = true;
      shell.result.hidden = false;
      shell.setActiveStep(3);
    } catch (err) {
      if (disposed) return;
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
      if (!disposed) {
        shell.progress.setVisible(false);
        updateSummary();
        grid.updateDecorations();
      }
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      disposed = true;
      releaseResultPreviews();
      clearAll();
      grid.destroy();
    },
  };
}
