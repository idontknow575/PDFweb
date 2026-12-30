import { createDownloadPanel } from '../components/download-panel';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { formatCalendarDate, type DateCalendarMode } from '../lib/date-format';
import { normalizeImageForPdf } from '../lib/image-processing';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import {
  A4_PORTRAIT_PT,
  ID_COPY_SCALE_MAX,
  ID_COPY_SCALE_MIN,
  computeIdCopyLayout,
  computeIdCopyWatermarkFontPt,
  type IdCopyImageInput,
} from '../lib/stage5b-ops';
import { runIdCopyInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

interface CardCropRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

interface CardSideState {
  name: string;
  blobUrl: string;
  imgEl: HTMLImageElement;
  rotation: 0 | 90 | 180 | 270;
  crop: CardCropRect;
}

const WM_PRESETS = ['租屋簽約', '辦理門號', '求職應徵', '開戶申請'] as const;
const WM_COLORS: Array<{ hex: string; label: string; cls: string }> = [
  { hex: '#4b5563', label: '灰色', cls: 'swatch--gray' },
  { hex: '#b93125', label: '紅色', cls: 'swatch--red' },
  { hex: '#195d63', label: '墨綠', cls: 'swatch--teal' },
];

let notoCanvasFontLoaded = false;

async function ensureCanvasNotoFont(): Promise<void> {
  if (notoCanvasFontLoaded || typeof FontFace === 'undefined' || !document.fonts) return;
  try {
    const fontUrl = new URL('/fonts/NotoSansTC-Regular.otf', window.location.origin).href;
    const face = new FontFace('ZhimoNotoCanvas', `url(${fontUrl})`);
    const loaded = await face.load();
    document.fonts.add(loaded);
    notoCanvasFontLoaded = true;
  } catch {
    // 退回系統預設無襯線字型
  }
}

function getRotatedDimensions(
  w: number,
  h: number,
  rot: 0 | 90 | 180 | 270,
): { rw: number; rh: number } {
  return rot === 90 || rot === 270 ? { rw: h, rh: w } : { rw: w, rh: h };
}

/**
 * 將單面證件套用 90° 旋轉與矩形裁切，繪製至指定 offscreen canvas 並回傳（呼叫端負責歸零釋放）
 */
function renderCardToCanvas(side: CardSideState): HTMLCanvasElement {
  const natW = Math.max(1, side.imgEl.naturalWidth || side.imgEl.width);
  const natH = Math.max(1, side.imgEl.naturalHeight || side.imgEl.height);
  const { rw, rh } = getRotatedDimensions(natW, natH, side.rotation);

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = rw;
  rotCanvas.height = rh;
  const rCtx = rotCanvas.getContext('2d')!;
  rCtx.save();
  rCtx.translate(rw / 2, rh / 2);
  rCtx.rotate((side.rotation * Math.PI) / 180);
  rCtx.drawImage(side.imgEl, -natW / 2, -natH / 2, natW, natH);
  rCtx.restore();

  const sx = Math.max(0, Math.round(side.crop.x * rw));
  const sy = Math.max(0, Math.round(side.crop.y * rh));
  const sw = Math.max(8, Math.min(rw - sx, Math.round(side.crop.w * rw)));
  const sh = Math.max(8, Math.min(rh - sy, Math.round(side.crop.h * rh)));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw;
  outCanvas.height = sh;
  const oCtx = outCanvas.getContext('2d')!;
  oCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  rotCanvas.width = 0;
  rotCanvas.height = 0;
  return outCanvas;
}

export function renderIdCopyPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.idCopy;
  const shell = createToolShell({
    icon: 'id-copy',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let frontSide: CardSideState | null = null;
  let backSide: CardSideState | null = null;
  let scaleFactor = 1;
  let wmColorHex = '#4b5563';
  let wmOpacityPct = 35;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;

  const panel = document.createElement('section');
  panel.className = 'tool-panel';

  // 正反面上傳與旋轉／裁切雙欄卡片
  const sidesGrid = document.createElement('div');
  sidesGrid.className = 'compare-upload-grid';

  function createSideEditor(which: 'front' | 'back') {
    const labelText = which === 'front' ? copy.frontLabel : copy.backLabel;
    const card = document.createElement('div');
    card.className = 'compare-slot';

    const head = document.createElement('div');
    head.className = 'redact-list-header';
    const title = document.createElement('span');
    title.className = 'field-group__label';
    title.textContent = labelText;

    const btnRow = document.createElement('div');
    btnRow.className = 'sign-placed-item__btns';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
    fileInput.hidden = true;
    fileInput.setAttribute('data-testid', `id-${which}-input`);

    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className = 'btn btn--secondary btn--sm';
    pickBtn.textContent = copy.pickImageBtn;
    pickBtn.addEventListener('click', () => {
      if (!isBusy) fileInput.click();
    });

    const rotLBtn = document.createElement('button');
    rotLBtn.type = 'button';
    rotLBtn.className = 'btn btn--ghost btn--sm';
    rotLBtn.setAttribute('data-testid', `id-${which}-rot-l`);
    rotLBtn.textContent = copy.rotLeftBtn;
    rotLBtn.hidden = true;

    const rotRBtn = document.createElement('button');
    rotRBtn.type = 'button';
    rotRBtn.className = 'btn btn--ghost btn--sm';
    rotRBtn.setAttribute('data-testid', `id-${which}-rot-r`);
    rotRBtn.textContent = copy.rotRightBtn;
    rotRBtn.hidden = true;

    const resetCropBtn = document.createElement('button');
    resetCropBtn.type = 'button';
    resetCropBtn.className = 'btn btn--ghost btn--sm';
    resetCropBtn.textContent = copy.resetCropBtn;
    resetCropBtn.hidden = true;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn--ghost btn--sm';
    removeBtn.textContent = copy.removeBtn;
    removeBtn.hidden = true;

    btnRow.append(pickBtn, rotLBtn, rotRBtn, resetCropBtn, removeBtn);
    head.append(title, btnRow);

    const status = document.createElement('p');
    status.className = 'field-group__hint';
    status.textContent = copy.sideHint;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.className = 'id-crop-canvas';
    cropCanvas.width = 320;
    cropCanvas.height = 200;
    cropCanvas.hidden = true;
    cropCanvas.setAttribute('data-testid', `id-${which}-crop-canvas`);

    card.append(head, fileInput, status, cropCanvas);

    const getState = () => (which === 'front' ? frontSide : backSide);
    const setState = (s: CardSideState | null) => {
      if (which === 'front') frontSide = s;
      else backSide = s;
    };

    function drawCropCanvas(): void {
      const s = getState();
      if (!s) {
        cropCanvas.hidden = true;
        return;
      }
      cropCanvas.hidden = false;
      const ctx = cropCanvas.getContext('2d');
      if (!ctx) return;

      const natW = Math.max(1, s.imgEl.naturalWidth || s.imgEl.width);
      const natH = Math.max(1, s.imgEl.naturalHeight || s.imgEl.height);
      const { rw, rh } = getRotatedDimensions(natW, natH, s.rotation);
      const scale = Math.min(340 / rw, 210 / rh);
      const dw = Math.max(1, Math.round(rw * scale));
      const dh = Math.max(1, Math.round(rh * scale));
      cropCanvas.width = dw;
      cropCanvas.height = dh;

      ctx.clearRect(0, 0, dw, dh);
      ctx.save();
      ctx.translate(dw / 2, dh / 2);
      ctx.rotate((s.rotation * Math.PI) / 180);
      ctx.drawImage(s.imgEl, -(natW * scale) / 2, -(natH * scale) / 2, natW * scale, natH * scale);
      ctx.restore();

      const cx = s.crop.x * dw;
      const cy = s.crop.y * dh;
      const cw = s.crop.w * dw;
      const ch = s.crop.h * dh;

      // 裁切區外半透明遮罩
      ctx.save();
      ctx.fillStyle = 'rgba(20, 25, 31, 0.45)';
      ctx.fillRect(0, 0, dw, cy);
      ctx.fillRect(0, cy + ch, dw, dh - (cy + ch));
      ctx.fillRect(0, cy, cx, ch);
      ctx.fillRect(cx + cw, cy, dw - (cx + cw), ch);
      ctx.strokeStyle = '#195d63';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cw, ch);
      ctx.restore();
    }

    // 簡易矩形裁切拖曳互動
    let dragging = false;
    let startX = 0;
    let startY = 0;

    const getCoords = (e: PointerEvent) => {
      const rect = cropCanvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
      };
    };

    cropCanvas.addEventListener('pointerdown', (e) => {
      const s = getState();
      if (!s) return;
      dragging = true;
      cropCanvas.setPointerCapture(e.pointerId);
      const pt = getCoords(e);
      startX = pt.x;
      startY = pt.y;
    });

    cropCanvas.addEventListener('pointermove', (e) => {
      const s = getState();
      if (!dragging || !s) return;
      const pt = getCoords(e);
      const x0 = Math.min(startX, pt.x);
      const y0 = Math.min(startY, pt.y);
      const w = Math.abs(pt.x - startX);
      const h = Math.abs(pt.y - startY);
      if (w >= 0.05 && h >= 0.05) {
        s.crop = { x: x0, y: y0, w, h };
        drawCropCanvas();
        drawA4Preview();
      }
    });

    const endCrop = () => {
      dragging = false;
    };
    cropCanvas.addEventListener('pointerup', endCrop);
    cropCanvas.addEventListener('pointercancel', endCrop);

    function syncButtons(): void {
      const has = Boolean(getState());
      rotLBtn.hidden = !has;
      rotRBtn.hidden = !has;
      resetCropBtn.hidden = !has;
      removeBtn.hidden = !has;
      pickBtn.textContent = has ? copy.replaceImageBtn : copy.pickImageBtn;
      runBtn.disabled = isBusy || (!frontSide && !backSide);
    }

    rotLBtn.addEventListener('click', () => {
      const s = getState();
      if (!s) return;
      s.rotation = (((s.rotation - 90) % 360) + 360) % 360 as 0 | 90 | 180 | 270;
      s.crop = { x: 0, y: 0, w: 1, h: 1 };
      drawCropCanvas();
      drawA4Preview();
    });

    rotRBtn.addEventListener('click', () => {
      const s = getState();
      if (!s) return;
      s.rotation = ((s.rotation + 90) % 360) as 0 | 90 | 180 | 270;
      s.crop = { x: 0, y: 0, w: 1, h: 1 };
      drawCropCanvas();
      drawA4Preview();
    });

    resetCropBtn.addEventListener('click', () => {
      const s = getState();
      if (!s) return;
      s.crop = { x: 0, y: 0, w: 1, h: 1 };
      drawCropCanvas();
      drawA4Preview();
    });

    removeBtn.addEventListener('click', () => {
      const s = getState();
      if (s) URL.revokeObjectURL(s.blobUrl);
      setState(null);
      status.textContent = '已移除圖片。';
      drawCropCanvas();
      syncButtons();
      drawA4Preview();
    });

    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      shell.clearAlerts();
      try {
        const norm = await normalizeImageForPdf(f);
        const imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('圖片載入失敗'));
          el.src = norm.previewBlobUrl;
        });
        const prev = getState();
        if (prev) URL.revokeObjectURL(prev.blobUrl);
        setState({
          name: f.name,
          blobUrl: norm.previewBlobUrl,
          imgEl,
          rotation: 0,
          crop: { x: 0, y: 0, w: 1, h: 1 },
        });
        status.textContent = `${f.name}（${norm.width}×${norm.height} px${norm.exifNormalized ? '，已自動轉正' : ''}）· 可拖曳框選裁切`;
        shell.setActiveStep(1);
        drawCropCanvas();
        syncButtons();
        drawA4Preview();
      } catch (err) {
        const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, f.name);
        shell.pushAlert({
          variant: 'error',
          title: appErr.title,
          message: appErr.message,
          suggestion: appErr.suggestion,
        });
      }
    });

    return { card, syncButtons, cleanup: () => { cropCanvas.width = 0; cropCanvas.height = 0; } };
  }

  const frontEditor = createSideEditor('front');
  const backEditor = createSideEditor('back');
  sidesGrid.append(frontEditor.card, backEditor.card);

  // 下方兩欄：左側 A4 即時預覽，右側排版與浮水印設定
  const mainLayout = document.createElement('div');
  mainLayout.className = 'crop-editor';

  const previewCol = document.createElement('div');
  previewCol.className = 'crop-preview-col';
  const previewTitle = document.createElement('p');
  previewTitle.className = 'field-group__label';
  previewTitle.textContent = copy.previewTitle;
  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'crop-preview-canvas';
  previewCanvas.width = 320;
  previewCanvas.height = 452;
  previewCanvas.setAttribute('data-testid', 'id-preview-canvas');
  previewCol.append(previewTitle, previewCanvas);

  const formCol = document.createElement('div');
  formCol.className = 'crop-form-col';

  // 比例切換
  const scaleGroup = document.createElement('div');
  scaleGroup.className = 'field-group';
  const scaleLabel = document.createElement('span');
  scaleLabel.className = 'field-group__label';
  scaleLabel.textContent = copy.scaleLabel;
  const scaleBtns = document.createElement('div');
  scaleBtns.className = 'segmented-group';

  const scale1Btn = document.createElement('button');
  scale1Btn.type = 'button';
  scale1Btn.className = 'segmented-btn segmented-btn--active';
  scale1Btn.setAttribute('data-testid', 'id-scale-1');
  scale1Btn.textContent = copy.scale1Btn;

  const scale13Btn = document.createElement('button');
  scale13Btn.type = 'button';
  scale13Btn.className = 'segmented-btn';
  scale13Btn.setAttribute('data-testid', 'id-scale-13');
  scale13Btn.textContent = copy.scale13Btn;

  const scaleCustomBtn = document.createElement('button');
  scaleCustomBtn.type = 'button';
  scaleCustomBtn.className = 'segmented-btn';
  scaleCustomBtn.setAttribute('data-testid', 'id-scale-custom');
  scaleCustomBtn.textContent = copy.scaleCustomBtn;

  const customScaleRow = document.createElement('div');
  customScaleRow.className = 'id-scale-custom-row';
  customScaleRow.hidden = true;
  customScaleRow.setAttribute('data-testid', 'id-scale-custom-row');

  const customScaleSlider = document.createElement('input');
  customScaleSlider.type = 'range';
  customScaleSlider.min = String(ID_COPY_SCALE_MIN);
  customScaleSlider.max = String(ID_COPY_SCALE_MAX);
  customScaleSlider.step = '0.05';
  customScaleSlider.value = '1';
  customScaleSlider.className = 'id-scale-slider';
  customScaleSlider.setAttribute('aria-label', '自訂證件縮放倍率');
  customScaleSlider.setAttribute('data-testid', 'id-scale-slider');

  const customScaleVal = document.createElement('span');
  customScaleVal.className = 'id-scale-value';
  customScaleVal.setAttribute('data-testid', 'id-scale-value');
  customScaleVal.textContent = '1.00×';

  customScaleSlider.addEventListener('input', () => {
    scaleFactor = Number(customScaleSlider.value);
    customScaleVal.textContent = `${scaleFactor.toFixed(2)}×`;
    drawA4Preview();
  });
  customScaleRow.append(customScaleSlider, customScaleVal);

  function setScaleMode(mode: '1' | '1.3' | 'custom'): void {
    scale1Btn.classList.toggle('segmented-btn--active', mode === '1');
    scale13Btn.classList.toggle('segmented-btn--active', mode === '1.3');
    scaleCustomBtn.classList.toggle('segmented-btn--active', mode === 'custom');
    customScaleRow.hidden = mode !== 'custom';
    if (mode === '1') {
      scaleFactor = 1;
      customScaleSlider.value = '1';
      customScaleVal.textContent = '1.00×';
    } else if (mode === '1.3') {
      scaleFactor = 1.3;
      customScaleSlider.value = '1.3';
      customScaleVal.textContent = '1.30×';
    } else {
      scaleFactor = Number(customScaleSlider.value);
      customScaleVal.textContent = `${scaleFactor.toFixed(2)}×`;
    }
    drawA4Preview();
  }

  scale1Btn.addEventListener('click', () => setScaleMode('1'));
  scale13Btn.addEventListener('click', () => setScaleMode('1.3'));
  scaleCustomBtn.addEventListener('click', () => setScaleMode('custom'));

  scaleBtns.append(scale1Btn, scale13Btn, scaleCustomBtn);
  scaleGroup.append(scaleLabel, scaleBtns, customScaleRow);

  // 專用浮水印文字與情境快選
  const wmGroup = document.createElement('div');
  wmGroup.className = 'field-group';
  const wmLabel = document.createElement('label');
  wmLabel.className = 'field-group__label';
  wmLabel.htmlFor = 'id-wm-input';
  wmLabel.textContent = copy.watermarkLabel;
  const wmInput = document.createElement('input');
  wmInput.type = 'text';
  wmInput.id = 'id-wm-input';
  wmInput.className = 'text-input';
  wmInput.value = copy.watermarkDefault;
  wmInput.setAttribute('data-testid', 'id-wm-input');
  wmInput.addEventListener('input', () => drawA4Preview());

  const presetRow = document.createElement('div');
  presetRow.className = 'inline-shortcut-row';
  for (const preset of WM_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn--ghost btn--sm';
    btn.setAttribute('data-testid', `id-wm-preset-${preset}`);
    btn.textContent = preset;
    btn.addEventListener('click', () => {
      wmInput.value = `僅供${preset}使用`;
      drawA4Preview();
    });
    presetRow.append(btn);
  }

  // 選用附加今日日期（民國／西元）
  const dateRow = document.createElement('div');
  dateRow.className = 'inline-shortcut-row';
  const dateCheckLabel = document.createElement('label');
  dateCheckLabel.className = 'checkbox-row';
  const dateCheck = document.createElement('input');
  dateCheck.type = 'checkbox';
  dateCheck.checked = false;
  dateCheck.setAttribute('data-testid', 'id-wm-date-enable');
  const dateCheckSpan = document.createElement('span');
  dateCheckSpan.textContent = copy.dateCheckLabel;
  dateCheckLabel.append(dateCheck, dateCheckSpan);

  const dateCalSelect = document.createElement('select');
  dateCalSelect.className = 'text-input text-input--sm';
  dateCalSelect.setAttribute('aria-label', '證件浮水印日期格式');
  dateCalSelect.setAttribute('data-testid', 'id-wm-date-cal');
  dateCalSelect.hidden = true;
  [
    { v: 'roc', t: `民國年（${formatCalendarDate('roc')}）` },
    { v: 'roc-short', t: `民國短格式（${formatCalendarDate('roc-short')}）` },
    { v: 'gregorian', t: `西元年（${formatCalendarDate('gregorian')}）` },
  ].forEach((opt) => {
    const o = document.createElement('option');
    o.value = opt.v;
    o.textContent = opt.t;
    dateCalSelect.append(o);
  });

  dateCheck.addEventListener('change', () => {
    dateCalSelect.hidden = !dateCheck.checked;
    drawA4Preview();
  });
  dateCalSelect.addEventListener('change', () => drawA4Preview());
  dateRow.append(dateCheckLabel, dateCalSelect);

  // 顏色與透明度
  const styleRow = document.createElement('div');
  styleRow.className = 'sign-pen-toolbar';
  const swatchBtns: HTMLButtonElement[] = [];
  for (const c of WM_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn ${c.cls}${c.hex === wmColorHex ? ' swatch-btn--active' : ''}`;
    btn.title = c.label;
    btn.setAttribute('aria-label', `浮水印顏色：${c.label}`);
    btn.addEventListener('click', () => {
      wmColorHex = c.hex;
      swatchBtns.forEach((b) => b.classList.remove('swatch-btn--active'));
      btn.classList.add('swatch-btn--active');
      drawA4Preview();
    });
    swatchBtns.push(btn);
    styleRow.append(btn);
  }

  const opacityLabel = document.createElement('label');
  opacityLabel.className = 'sign-width-label';
  const opacityValSpan = document.createElement('span');
  opacityValSpan.textContent = `透明度 ${wmOpacityPct}%`;
  const opacitySlider = document.createElement('input');
  opacitySlider.type = 'range';
  opacitySlider.min = '15';
  opacitySlider.max = '75';
  opacitySlider.value = String(wmOpacityPct);
  opacitySlider.addEventListener('input', () => {
    wmOpacityPct = Number(opacitySlider.value);
    opacityValSpan.textContent = `透明度 ${wmOpacityPct}%`;
    drawA4Preview();
  });
  opacityLabel.append(opacityValSpan, opacitySlider);
  styleRow.append(opacityLabel);

  wmGroup.append(wmLabel, wmInput, presetRow, dateRow, styleRow);

  // 預設勾選扁平化防拆
  const flattenBox = document.createElement('div');
  flattenBox.className = 'flatten-box';
  const flattenLabel = document.createElement('label');
  flattenLabel.className = 'checkbox-row';
  const flattenCheck = document.createElement('input');
  flattenCheck.type = 'checkbox';
  flattenCheck.checked = true;
  flattenCheck.setAttribute('data-testid', 'id-flatten-check');
  const flattenSpan = document.createElement('span');
  flattenSpan.textContent = copy.flattenLabel;
  flattenLabel.append(flattenCheck, flattenSpan);

  const flattenHint = document.createElement('p');
  flattenHint.className = 'field-group__hint';
  flattenHint.textContent = copy.flattenHint;
  flattenBox.append(flattenLabel, flattenHint);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'id-run-btn');
  runBtn.disabled = true;
  runBtn.textContent = copy.runBtn;
  runBtn.addEventListener('click', () => {
    void handleGenerate();
  });

  formCol.append(scaleGroup, wmGroup, flattenBox, runBtn);
  mainLayout.append(previewCol, formCol);
  panel.append(sidesGrid, mainLayout);
  shell.workspace.append(panel);

  function getComposedWatermarkText(): string {
    const base = wmInput.value.trim();
    if (!dateCheck.checked) return base;
    const dStr = formatCalendarDate(dateCalSelect.value as DateCalendarMode);
    return base ? `${base} ${dStr}` : dStr;
  }

  /**
   * 將 A4 證件影本繪製至任意解析度畫布（供即時預覽與 220 DPI 扁平化輸出共用）
   */
  function drawComposedA4ToCanvas(canvas: HTMLCanvasElement, scalePxPerPt: number): void {
    const layout = computeIdCopyLayout(scaleFactor, Boolean(frontSide), Boolean(backSide));
    const cw = Math.max(1, Math.round(layout.pageWidthPt * scalePxPerPt));
    const ch = Math.max(1, Math.round(layout.pageHeightPt * scalePxPerPt));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    const drawSideBox = (side: CardSideState | null, box: typeof layout.frontBox) => {
      if (!side || !box) return;
      const cardCanvas = renderCardToCanvas(side);
      try {
        const bx = box.x * scalePxPerPt;
        const by = box.yTop * scalePxPerPt;
        const bw = box.width * scalePxPerPt;
        const bh = box.height * scalePxPerPt;
        // 等比置中放入證件框，絕不拉伸變形
        const s = Math.min(bw / Math.max(1, cardCanvas.width), bh / Math.max(1, cardCanvas.height));
        const dw = cardCanvas.width * s;
        const dh = cardCanvas.height * s;
        ctx.drawImage(cardCanvas, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
      } finally {
        cardCanvas.width = 0;
        cardCanvas.height = 0;
      }
    };

    drawSideBox(frontSide, layout.frontBox);
    drawSideBox(backSide, layout.backBox);

    const wmText = getComposedWatermarkText();
    const cardBoxes = [layout.frontBox, layout.backBox].filter((b): b is NonNullable<typeof b> =>
      Boolean(b),
    );
    if (wmText && cardBoxes.length > 0) {
      const fontPt = computeIdCopyWatermarkFontPt(scaleFactor);
      const fontPx = Math.max(8, fontPt * scalePxPerPt);
      ctx.save();
      ctx.font = `600 ${fontPx}px "ZhimoNotoCanvas", "Noto Sans TC", sans-serif`;
      ctx.fillStyle = wmColorHex;
      ctx.globalAlpha = wmOpacityPct / 100;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const box of cardBoxes) {
        const cx = (box.x + box.width / 2) * scalePxPerPt;
        const cy = (box.yTop + box.height / 2) * scalePxPerPt;
        const bw = box.width * scalePxPerPt;
        const bh = box.height * scalePxPerPt;
        const offsets = [
          { dx: -bw * 0.2, dy: -bh * 0.34 },
          { dx: 0, dy: 0 },
          { dx: bw * 0.2, dy: bh * 0.34 },
        ];
        for (const off of offsets) {
          ctx.save();
          ctx.translate(cx + off.dx, cy + off.dy);
          ctx.rotate((-26 * Math.PI) / 180);
          ctx.fillText(wmText, 0, 0);
          ctx.restore();
        }
      }
      ctx.restore();
    }
  }

  function drawA4Preview(): void {
    const scalePxPerPt = 320 / A4_PORTRAIT_PT.w;
    drawComposedA4ToCanvas(previewCanvas, scalePxPerPt);
  }

  async function cardToJpegInput(side: CardSideState | null): Promise<IdCopyImageInput | undefined> {
    if (!side) return undefined;
    const c = renderCardToCanvas(side);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        c.toBlob((b) => resolve(b), 'image/jpeg', 0.92),
      );
      if (!blob) throw new Error('證件圖片編碼失敗');
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: 'image/jpeg' };
    } finally {
      c.width = 0;
      c.height = 0;
    }
  }

  function releaseResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  async function handleGenerate(): Promise<void> {
    if (isBusy || (!frontSide && !backSide)) return;
    isBusy = true;
    runBtn.disabled = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    releaseResultPreviews();

    try {
      shell.setActiveStep(2);
      shell.progress.setVisible(true);
      shell.progress.setProgress(15, '正在準備證件影本排版...');

      const wmText = getComposedWatermarkText();
      let flattenedPage: IdCopyImageInput | undefined;
      let frontInput: IdCopyImageInput | undefined;
      let backInput: IdCopyImageInput | undefined;

      if (flattenCheck.checked) {
        shell.progress.setProgress(35, '正在以 220 DPI 合併浮水印與證件影像...');
        await ensureCanvasNotoFont();
        const hiResCanvas = document.createElement('canvas');
        try {
          drawComposedA4ToCanvas(hiResCanvas, 220 / 72);
          const blob = await new Promise<Blob | null>((resolve) =>
            hiResCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92),
          );
          if (!blob) throw new Error('A4 影本影像編碼失敗');
          flattenedPage = {
            bytes: new Uint8Array(await blob.arrayBuffer()),
            mimeType: 'image/jpeg',
          };
        } finally {
          hiResCanvas.width = 0;
          hiResCanvas.height = 0;
        }
      } else {
        frontInput = await cardToJpegInput(frontSide);
        backInput = await cardToJpegInput(backSide);
      }

      const res = await runIdCopyInWorker(
        {
          flattenedPage,
          front: frontInput,
          back: backInput,
          scaleFactor,
          watermarkText: wmText,
          watermarkOpacity: wmOpacityPct / 100,
          watermarkColorHex: wmColorHex,
        },
        (p) => shell.progress.setProgress(Math.round(50 + p.percent * 0.44), p.label),
      );

      shell.progress.setProgress(96, '正在產生結果預覽...');
      resultPreviews = await renderPreviewStrip(res.bytes, 1, 160);

      const dateTag = formatCalendarDate('roc-short').replace(/\//g, '');
      const downloadPanel = createDownloadPanel({
        bytes: res.bytes,
        defaultFileName: sanitizeOutputFilename(`證件影本_${dateTag}.pdf`),
        pageCount: 1,
        summaryText: res.flattened
          ? `已完成單頁 A4 證件影本（已扁平化轉圖防拆並清除中繼資料，${formatFileSize(res.bytes.byteLength)}）`
          : `已完成單頁 A4 證件影本（標準比例排版，已清除中繼資料，${formatFileSize(res.bytes.byteLength)}）`,
        previews: resultPreviews,
        onReset: () => {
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
      runBtn.disabled = !frontSide && !backSide;
    }
  }

  drawA4Preview();

  return {
    element: shell.page,
    cleanup: () => {
      releaseResultPreviews();
      if (frontSide) URL.revokeObjectURL(frontSide.blobUrl);
      if (backSide) URL.revokeObjectURL(backSide.blobUrl);
      frontEditor.cleanup();
      backEditor.cleanup();
      previewCanvas.width = 0;
      previewCanvas.height = 0;
    },
  };
}
