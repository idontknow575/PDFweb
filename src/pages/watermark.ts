import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { formatCalendarDate, type DateCalendarMode } from '../lib/date-format';
import type { WatermarkLayout, WatermarkOptions } from '../lib/page-ops';
import { parsePageRange } from '../lib/page-ranges';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import {
  inspectPdfForPreview,
  renderPreviewStrip,
  type PageThumbnailItem,
} from '../lib/pdfjs';
import { runWatermarkInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type WatermarkKind = 'text' | 'image';

function detectImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

export function renderWatermarkPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.watermark;
  const shell = createToolShell({
    icon: 'watermark',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let pageCount = 0;
  let firstPageBlobUrl: string | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;

  let kind: WatermarkKind = 'text';
  let text: string = copy.defaultText;
  let fontSize = 44;
  let colorHex = '#195d63';
  let opacityPct = 28;
  let angle = -35;
  let layout: WatermarkLayout = 'center';
  let scope: 'all' | 'custom' = 'all';
  let customRange = '1';

  let wmImageBytes: Uint8Array | null = null;
  let wmImageMime: 'image/png' | 'image/jpeg' | null = null;
  let wmImageName = '';
  let wmImageBlobUrl: string | null = null;
  let scalePercent = 40;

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
  summary.setAttribute('data-testid', 'watermark-summary');

  const changeBtn = document.createElement('button');
  changeBtn.type = 'button';
  changeBtn.className = 'btn btn--ghost btn--sm';
  changeBtn.textContent = UI_COPY.common.changeFile;
  changeBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });
  toolbar.append(summary, changeBtn);

  const editorLayout = document.createElement('div');
  editorLayout.className = 'crop-editor';

  // 左欄：即時浮水印預覽畫布
  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';

  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;

  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'crop-preview-canvas';
  previewCanvas.width = 300;
  previewCanvas.height = 400;

  previewCol.append(previewTitle, previewCanvas);

  // 右欄：設定
  const formCol = document.createElement('div');
  formCol.className = 'crop-form-col';

  const kindGroup = document.createElement('div');
  kindGroup.className = 'segmented-group';
  const textModeBtn = document.createElement('button');
  textModeBtn.type = 'button';
  textModeBtn.className = 'segmented-btn segmented-btn--active';
  textModeBtn.setAttribute('data-testid', 'wm-kind-text');
  textModeBtn.textContent = copy.textModeBtn;

  const imgModeBtn = document.createElement('button');
  imgModeBtn.type = 'button';
  imgModeBtn.className = 'segmented-btn';
  imgModeBtn.setAttribute('data-testid', 'wm-kind-image');
  imgModeBtn.textContent = copy.imageModeBtn;

  kindGroup.append(textModeBtn, imgModeBtn);

  // 文字選項群組
  const textFields = document.createElement('div');
  textFields.className = 'form-stack';

  const textGroup = document.createElement('div');
  textGroup.className = 'field-group';
  const textLabel = document.createElement('label');
  textLabel.className = 'field-group__label';
  textLabel.htmlFor = 'wm-text';
  textLabel.textContent = copy.textLabel;
  const textInput = document.createElement('input');
  textInput.type = 'text';
  textInput.id = 'wm-text';
  textInput.className = 'text-input';
  textInput.setAttribute('data-testid', 'wm-text-input');
  textInput.value = text;
  textInput.addEventListener('input', () => {
    text = textInput.value;
    drawPreview();
  });

  // 插入今日日期快捷列（可切民國／西元）
  const dateShortcutRow = document.createElement('div');
  dateShortcutRow.className = 'inline-shortcut-row';

  const dateCalSelect = document.createElement('select');
  dateCalSelect.className = 'text-input text-input--sm';
  dateCalSelect.setAttribute('aria-label', '浮水印日期格式');
  dateCalSelect.setAttribute('data-testid', 'wm-date-calendar');
  [
    { v: 'roc', t: '民國年（民國 YYY 年 M 月 D 日）' },
    { v: 'roc-short', t: '民國短格式（YYY/MM/DD）' },
    { v: 'gregorian', t: '西元年（YYYY/MM/DD）' },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    dateCalSelect.append(o);
  });

  const insertDateBtn = document.createElement('button');
  insertDateBtn.type = 'button';
  insertDateBtn.className = 'btn btn--secondary btn--sm';
  insertDateBtn.setAttribute('data-testid', 'wm-insert-date-btn');
  insertDateBtn.textContent = copy.insertDateBtn;
  insertDateBtn.addEventListener('click', () => {
    const dateStr = formatCalendarDate(dateCalSelect.value as DateCalendarMode);
    const current = textInput.value.trim();
    textInput.value = current ? `${current} ${dateStr}` : dateStr;
    text = textInput.value;
    drawPreview();
  });

  dateShortcutRow.append(dateCalSelect, insertDateBtn);
  textGroup.append(textLabel, textInput, dateShortcutRow);

  const textStyleRow = document.createElement('div');
  textStyleRow.className = 'form-grid-2';

  const fsGroup = document.createElement('div');
  fsGroup.className = 'field-group';
  const fsLabel = document.createElement('label');
  fsLabel.className = 'field-group__label';
  fsLabel.htmlFor = 'wm-fontsize';
  fsLabel.textContent = '字體大小（pt）';
  const fsInput = document.createElement('input');
  fsInput.type = 'number';
  fsInput.id = 'wm-fontsize';
  fsInput.className = 'text-input';
  fsInput.min = '10';
  fsInput.max = '144';
  fsInput.value = String(fontSize);
  fsInput.addEventListener('input', () => {
    fontSize = Math.max(10, Math.min(144, Number(fsInput.value) || 44));
    drawPreview();
  });
  fsGroup.append(fsLabel, fsInput);

  const colorGroup = document.createElement('div');
  colorGroup.className = 'field-group';
  const colorLabel = document.createElement('label');
  colorLabel.className = 'field-group__label';
  colorLabel.htmlFor = 'wm-color';
  colorLabel.textContent = '文字顏色';
  const colorInput = document.createElement('input');
  colorInput.type = 'color';
  colorInput.id = 'wm-color';
  colorInput.className = 'color-input';
  colorInput.value = colorHex;
  colorInput.addEventListener('input', () => {
    colorHex = colorInput.value;
    drawPreview();
  });
  colorGroup.append(colorLabel, colorInput);

  textStyleRow.append(fsGroup, colorGroup);
  textFields.append(textGroup, textStyleRow);

  // 圖片選項群組
  const imageFields = document.createElement('div');
  imageFields.className = 'form-stack';
  imageFields.hidden = true;

  const imgUploadGroup = document.createElement('div');
  imgUploadGroup.className = 'field-group';
  const imgLabel = document.createElement('label');
  imgLabel.className = 'field-group__label';
  imgLabel.htmlFor = 'wm-image-input';
  imgLabel.textContent = '選擇浮水印圖片（PNG 或 JPG）';
  const imgInput = document.createElement('input');
  imgInput.type = 'file';
  imgInput.id = 'wm-image-input';
  imgInput.accept = 'image/png,image/jpeg,.png,.jpg,.jpeg';
  imgInput.setAttribute('data-testid', 'wm-image-input');
  const imgNameHint = document.createElement('p');
  imgNameHint.className = 'field-group__hint';
  imgNameHint.textContent = '尚未選擇圖片。';
  imgInput.addEventListener('change', () => {
    const f = imgInput.files?.[0];
    imgInput.value = '';
    if (f) void loadWatermarkImage(f);
  });
  imgUploadGroup.append(imgLabel, imgInput, imgNameHint);

  const scaleGroup = document.createElement('div');
  scaleGroup.className = 'field-group';
  const scaleLabel = document.createElement('label');
  scaleLabel.className = 'field-group__label';
  scaleLabel.htmlFor = 'wm-scale';
  scaleLabel.textContent = `圖片寬度比例：${scalePercent}%`;
  const scaleInput = document.createElement('input');
  scaleInput.type = 'range';
  scaleInput.id = 'wm-scale';
  scaleInput.min = '10';
  scaleInput.max = '90';
  scaleInput.value = String(scalePercent);
  scaleInput.addEventListener('input', () => {
    scalePercent = Number(scaleInput.value);
    scaleLabel.textContent = `圖片寬度比例：${scalePercent}%`;
    drawPreview();
  });
  scaleGroup.append(scaleLabel, scaleInput);

  imageFields.append(imgUploadGroup, scaleGroup);

  // 共用：透明度、旋轉角度、排列方式、頁碼範圍
  const slidersGrid = document.createElement('div');
  slidersGrid.className = 'form-grid-2';

  const opacityGroup = document.createElement('div');
  opacityGroup.className = 'field-group';
  const opacityLabel = document.createElement('label');
  opacityLabel.className = 'field-group__label';
  opacityLabel.htmlFor = 'wm-opacity';
  opacityLabel.textContent = `透明度：${opacityPct}%`;
  const opacityInput = document.createElement('input');
  opacityInput.type = 'range';
  opacityInput.id = 'wm-opacity';
  opacityInput.setAttribute('data-testid', 'wm-opacity');
  opacityInput.min = '5';
  opacityInput.max = '100';
  opacityInput.value = String(opacityPct);
  opacityInput.addEventListener('input', () => {
    opacityPct = Number(opacityInput.value);
    opacityLabel.textContent = `透明度：${opacityPct}%`;
    drawPreview();
  });
  opacityGroup.append(opacityLabel, opacityInput);

  const angleGroup = document.createElement('div');
  angleGroup.className = 'field-group';
  const angleLabel = document.createElement('label');
  angleLabel.className = 'field-group__label';
  angleLabel.htmlFor = 'wm-angle';
  angleLabel.textContent = `旋轉角度：${angle}°`;
  const angleInput = document.createElement('input');
  angleInput.type = 'range';
  angleInput.id = 'wm-angle';
  angleInput.setAttribute('data-testid', 'wm-angle');
  angleInput.min = '-90';
  angleInput.max = '90';
  angleInput.value = String(angle);
  angleInput.addEventListener('input', () => {
    angle = Number(angleInput.value);
    angleLabel.textContent = `旋轉角度：${angle}°`;
    drawPreview();
  });
  angleGroup.append(angleLabel, angleInput);

  slidersGrid.append(opacityGroup, angleGroup);

  const layoutScopeGrid = document.createElement('div');
  layoutScopeGrid.className = 'form-grid-2';

  const layoutGroup = document.createElement('div');
  layoutGroup.className = 'field-group';
  const layoutLabel = document.createElement('label');
  layoutLabel.className = 'field-group__label';
  layoutLabel.htmlFor = 'wm-layout';
  layoutLabel.textContent = '排列方式';
  const layoutSelect = document.createElement('select');
  layoutSelect.id = 'wm-layout';
  layoutSelect.className = 'text-input';
  [
    { v: 'center', t: '單一置中' },
    { v: 'tile', t: '整頁平鋪' },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    layoutSelect.append(o);
  });
  layoutSelect.addEventListener('change', () => {
    layout = layoutSelect.value as WatermarkLayout;
    drawPreview();
  });
  layoutGroup.append(layoutLabel, layoutSelect);

  const scopeGroup = document.createElement('div');
  scopeGroup.className = 'field-group';
  const scopeLabel = document.createElement('label');
  scopeLabel.className = 'field-group__label';
  scopeLabel.htmlFor = 'wm-scope';
  scopeLabel.textContent = '套用頁面';
  const scopeSelect = document.createElement('select');
  scopeSelect.id = 'wm-scope';
  scopeSelect.className = 'text-input';
  [
    { v: 'all', t: '全部頁面' },
    { v: 'custom', t: '指定頁碼範圍' },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    scopeSelect.append(o);
  });
  scopeGroup.append(scopeLabel, scopeSelect);

  layoutScopeGrid.append(layoutGroup, scopeGroup);

  const customRangeWrap = document.createElement('div');
  customRangeWrap.className = 'field-group';
  customRangeWrap.hidden = true;
  const customRangeInput = document.createElement('input');
  customRangeInput.type = 'text';
  customRangeInput.className = 'text-input';
  customRangeInput.placeholder = '例如：1-3, 5';
  customRangeInput.value = customRange;
  customRangeInput.addEventListener('input', () => {
    customRange = customRangeInput.value;
  });
  customRangeWrap.append(customRangeInput);

  scopeSelect.addEventListener('change', () => {
    scope = scopeSelect.value as 'all' | 'custom';
    customRangeWrap.hidden = scope !== 'custom';
  });

  function switchKind(next: WatermarkKind): void {
    kind = next;
    textModeBtn.classList.toggle('segmented-btn--active', kind === 'text');
    imgModeBtn.classList.toggle('segmented-btn--active', kind === 'image');
    textFields.hidden = kind !== 'text';
    imageFields.hidden = kind !== 'image';
    drawPreview();
  }

  textModeBtn.addEventListener('click', () => switchKind('text'));
  imgModeBtn.addEventListener('click', () => switchKind('image'));

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'wm-run-btn');
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleApply();
  });

  formCol.append(kindGroup, textFields, imageFields, slidersGrid, layoutScopeGrid, customRangeWrap, runBtn);
  editorLayout.append(previewCol, formCol);
  panel.append(toolbar, editorLayout);
  shell.workspace.append(dropzone.element, panel);

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function releaseFirstPageBlob(): void {
    if (firstPageBlobUrl) {
      URL.revokeObjectURL(firstPageBlobUrl);
      firstPageBlobUrl = null;
    }
  }

  function releaseWmImageBlob(): void {
    if (wmImageBlobUrl) {
      URL.revokeObjectURL(wmImageBlobUrl);
      wmImageBlobUrl = null;
    }
  }

  function drawPreview(): void {
    const ctx = previewCanvas.getContext('2d');
    if (!ctx || !firstPageBlobUrl) return;

    const baseImg = new Image();
    baseImg.onload = () => {
      const ratio = Math.min(300 / baseImg.width, 400 / baseImg.height);
      const dw = Math.max(1, Math.round(baseImg.width * ratio));
      const dh = Math.max(1, Math.round(baseImg.height * ratio));
      previewCanvas.width = dw;
      previewCanvas.height = dh;

      ctx.clearRect(0, 0, dw, dh);
      ctx.drawImage(baseImg, 0, 0, dw, dh);

      const alpha = opacityPct / 100;
      const rad = (-angle * Math.PI) / 180; // Canvas Y 軸向下，與 PDF 逆時針角度相反

      if (kind === 'text') {
        const label = text.trim();
        if (!label) return;
        const pxSize = Math.max(9, Math.round(fontSize * (dw / 595)));
        const drawOne = (cx: number, cy: number) => {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(rad);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = colorHex;
          ctx.font = `700 ${pxSize}px "Noto Sans TC", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, 0, 0);
          ctx.restore();
        };

        if (layout === 'tile') {
          for (let r = 0; r < 4; r += 1) {
            for (let c = 0; c < 3; c += 1) {
              drawOne(((c + 0.5) / 3) * dw, ((r + 0.5) / 4) * dh);
            }
          }
        } else {
          drawOne(dw / 2, dh / 2);
        }
      } else if (kind === 'image' && wmImageBlobUrl) {
        const overlay = new Image();
        overlay.onload = () => {
          const baseW = dw * (scalePercent / 100);
          const drawW = layout === 'tile' ? baseW * 0.45 : baseW;
          const drawH = drawW * (overlay.height / Math.max(1, overlay.width));
          const drawOne = (cx: number, cy: number) => {
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(rad);
            ctx.globalAlpha = alpha;
            ctx.drawImage(overlay, -drawW / 2, -drawH / 2, drawW, drawH);
            ctx.restore();
          };
          if (layout === 'tile') {
            for (let r = 0; r < 3; r += 1) {
              for (let c = 0; c < 3; c += 1) {
                drawOne(((c + 0.5) / 3) * dw, ((r + 0.5) / 3) * dh);
              }
            }
          } else {
            drawOne(dw / 2, dh / 2);
          }
        };
        overlay.src = wmImageBlobUrl;
      }
    };
    baseImg.src = firstPageBlobUrl;
  }

  async function loadPdfFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.workspace.hidden = false;
    dropzone.setDisabled(true);
    shell.progress.setVisible(true);
    shell.progress.setProgress(20, `正在讀取「${file.name}」...`);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdfForPreview(bytes, file.name);
      releaseFirstPageBlob();

      fileName = file.name;
      fileBytes = bytes;
      pageCount = info.pageCount;
      firstPageBlobUrl = info.previewBlobUrl;

      summary.textContent = `${fileName} · 共 ${pageCount} 頁 · ${formatFileSize(file.size)}`;
      dropzone.element.classList.add('dropzone--compact');
      panel.hidden = false;
      shell.setActiveStep(1);
      drawPreview();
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

  async function loadWatermarkImage(file: File): Promise<void> {
    shell.clearAlerts();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = detectImageMime(bytes);
    if (!mime) {
      shell.pushAlert({
        variant: 'error',
        title: '圖片格式不支援',
        message: `「${file.name}」不是有效的 PNG 或 JPG 圖片。`,
        suggestion: '請選擇 PNG 或 JPG 格式的浮水印圖片。',
      });
      return;
    }

    releaseWmImageBlob();
    wmImageBytes = bytes;
    wmImageMime = mime;
    wmImageName = file.name;
    wmImageBlobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
    imgNameHint.textContent = `已選擇：${wmImageName}（${formatFileSize(file.size)}）`;
    drawPreview();
  }

  async function handleApply(): Promise<void> {
    if (isBusy || !fileBytes) return;
    shell.clearAlerts();

    let targetPages: 'all' | number[] = 'all';
    if (scope === 'custom') {
      try {
        targetPages = parsePageRange(customRange, pageCount);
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
    }

    let options: WatermarkOptions;
    if (kind === 'text') {
      if (!text.trim()) {
        shell.pushAlert({
          variant: 'error',
          title: copy.emptyTextTitle,
          message: copy.emptyTextMessage,
          suggestion: copy.emptyTextSuggestion,
        });
        return;
      }
      options = {
        kind: 'text',
        text: text.trim(),
        fontSize,
        colorHex,
        opacity: opacityPct / 100,
        angle,
        layout,
        targetPages,
      };
    } else {
      if (!wmImageBytes || !wmImageMime) {
        shell.pushAlert({
          variant: 'error',
          title: copy.emptyImageTitle,
          message: copy.emptyImageMessage,
          suggestion: copy.emptyImageSuggestion,
        });
        return;
      }
      options = {
        kind: 'image',
        imageBytes: wmImageBytes,
        mimeType: wmImageMime,
        scalePercent,
        opacity: opacityPct / 100,
        angle,
        layout,
        targetPages,
      };
    }

    isBusy = true;
    shell.setActiveStep(2);
    shell.progress.setVisible(true);
    shell.progress.setProgress(8, '正在背景套用浮水印...');
    runBtn.disabled = true;

    try {
      const res = await runWatermarkInWorker(
        { name: fileName, bytes: fileBytes },
        options,
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      releaseResultPreviews();
      try {
        resultPreviews = await renderPreviewStrip(res.bytes, 6, 128);
      } catch {
        resultPreviews = [];
      }

      const defaultName = sanitizeOutputFilename(`${fileName.replace(/\.pdf$/i, '')}_浮水印.pdf`);
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: defaultName,
        pageCount: res.pageCount,
        summaryText: `已為 ${res.watermarkedCount} 頁加上${kind === 'text' ? '文字' : '圖片'}浮水印（共 ${res.pageCount} 頁，${formatFileSize(res.bytes.byteLength)}）。`,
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
      runBtn.disabled = !fileBytes;
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      releaseFirstPageBlob();
      releaseWmImageBlob();
      releaseResultPreviews();
      previewCanvas.width = 0;
      previewCanvas.height = 0;
      fileBytes = null;
      wmImageBytes = null;
    },
  };
}
