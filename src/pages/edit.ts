import { createDownloadPanel } from '../components/download-panel';
import { createFileDropzone } from '../components/file-dropzone';
import {
  openPdfThumbnailSession,
  type PdfThumbnailSession,
} from '../components/page-thumbnail-grid';
import { createToolShell } from '../components/tool-shell';
import { UI_COPY } from '../content/ui-copy';
import { detectSupportedImageMime } from '../lib/image-processing';
import {
  classifyPdfError,
  formatFileSize,
  sanitizeOutputFilename,
} from '../lib/pdf-validation';
import { renderPreviewStrip, type PageThumbnailItem } from '../lib/pdfjs';
import type { EditAnnotation, EditImageAsset } from '../lib/stage4-ops';
import { runEditPdfInWorker } from '../lib/worker-client';
import { PdfAppError } from '../types/pdf';

type EditToolMode = 'select' | 'text' | 'image' | 'rect' | 'rect-fill' | 'line' | 'highlight';

interface LocalImageAsset extends EditImageAsset {
  label: string;
  width: number;
  height: number;
  blobUrl: string;
  imgEl: HTMLImageElement;
}

const PRESET_COLORS: Array<{ hex: string; label: string; cls: string }> = [
  { hex: '#14191f', label: '墨黑', cls: 'swatch--black' },
  { hex: '#b93125', label: '硃紅', cls: 'swatch--red' },
  { hex: '#164b9a', label: '深藍', cls: 'swatch--blue' },
  { hex: '#1c7c54', label: '松綠', cls: 'swatch--green' },
  { hex: '#facc15', label: '螢光黃', cls: 'swatch--yellow' },
];

export function renderEditPage(): { element: HTMLElement; cleanup: () => void } {
  const copy = UI_COPY.tools.edit;
  const shell = createToolShell({
    icon: 'edit',
    title: copy.title,
    description: copy.description,
    steps: [...copy.steps],
  });

  let fileName = '';
  let fileBytes: Uint8Array | null = null;
  let session: PdfThumbnailSession | null = null;
  let totalPages = 0;
  let currentPage = 1;
  let currentPagePtHeight = 842;
  let currentPageImg: HTMLImageElement | null = null;
  let currentPageBlobUrl: string | null = null;
  let resultPreviews: PageThumbnailItem[] = [];
  let isBusy = false;
  let renderSeq = 0;

  let activeTool: EditToolMode = 'text';
  let activeColorHex = '#b93125';
  let activeStrokeWidth = 3;
  let activeFontSize = 18;
  let annotations: EditAnnotation[] = [];
  let selectedId: string | null = null;
  const imageAssets = new Map<string, LocalImageAsset>();
  let annSeq = 1;
  let imgSeq = 1;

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

  // 頂部檔案與頁碼列
  const toolbar = document.createElement('div');
  toolbar.className = 'merge-toolbar';

  const summary = document.createElement('p');
  summary.className = 'merge-toolbar__summary';
  summary.setAttribute('data-testid', 'edit-summary');

  const pager = document.createElement('div');
  pager.className = 'merge-toolbar__actions';

  const prevPageBtn = document.createElement('button');
  prevPageBtn.type = 'button';
  prevPageBtn.className = 'btn btn--secondary btn--sm';
  prevPageBtn.setAttribute('data-testid', 'edit-prev-page');
  prevPageBtn.textContent = UI_COPY.common.prevPage;
  prevPageBtn.addEventListener('click', () => {
    if (currentPage > 1) void goToPage(currentPage - 1);
  });

  const pageIndicator = document.createElement('span');
  pageIndicator.className = 'meta-chip';
  pageIndicator.setAttribute('data-testid', 'edit-page-indicator');

  const nextPageBtn = document.createElement('button');
  nextPageBtn.type = 'button';
  nextPageBtn.className = 'btn btn--secondary btn--sm';
  nextPageBtn.setAttribute('data-testid', 'edit-next-page');
  nextPageBtn.textContent = UI_COPY.common.nextPage;
  nextPageBtn.addEventListener('click', () => {
    if (currentPage < totalPages) void goToPage(currentPage + 1);
  });

  const changeFileBtn = document.createElement('button');
  changeFileBtn.type = 'button';
  changeFileBtn.className = 'btn btn--ghost btn--sm';
  changeFileBtn.textContent = UI_COPY.common.changeFile;
  changeFileBtn.addEventListener('click', () => {
    if (!isBusy) dropzone.input.click();
  });

  pager.append(prevPageBtn, pageIndicator, nextPageBtn, changeFileBtn);
  toolbar.append(summary, pager);

  // 主工作區：左側工具設定 + 右側互動畫布
  const editor = document.createElement('div');
  editor.className = 'sign-editor';

  const leftCol = document.createElement('div');
  leftCol.className = 'sign-controls';

  const toolSectionLabel = document.createElement('p');
  toolSectionLabel.className = 'field-group__label';
  toolSectionLabel.textContent = copy.toolSectionLabel;

  const toolGrid = document.createElement('div');
  toolGrid.className = 'edit-tool-grid';

  const toolDefs: Array<{ id: EditToolMode; label: string }> = [
    { id: 'select', label: '選取／移動' },
    { id: 'text', label: '文字' },
    { id: 'image', label: '圖片' },
    { id: 'rect', label: '空心矩形' },
    { id: 'rect-fill', label: '實心矩形' },
    { id: 'line', label: '線條' },
    { id: 'highlight', label: '螢光標記' },
  ];

  const toolBtns = new Map<EditToolMode, HTMLButtonElement>();
  for (const def of toolDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      def.id === activeTool ? 'segmented-btn segmented-btn--active' : 'segmented-btn';
    btn.setAttribute('data-testid', `edit-tool-${def.id}`);
    btn.textContent = def.label;
    btn.addEventListener('click', () => {
      setActiveTool(def.id);
    });
    toolBtns.set(def.id, btn);
    toolGrid.append(btn);
  }

  // 文字工具面板
  const textBox = document.createElement('div');
  textBox.className = 'edit-subpanel';

  const textLabel = document.createElement('label');
  textLabel.className = 'field-group';
  const textTitle = document.createElement('span');
  textTitle.className = 'field-group__label';
  textTitle.textContent = copy.textLabel;
  const textInput = document.createElement('textarea');
  textInput.className = 'text-input';
  textInput.rows = 2;
  textInput.value = copy.textDefault;
  textInput.placeholder = copy.textPlaceholder;
  textInput.setAttribute('data-testid', 'edit-text-input');
  textLabel.append(textTitle, textInput);

  const fontSizeRow = document.createElement('label');
  fontSizeRow.className = 'field-group';
  const fontSizeLabel = document.createElement('span');
  fontSizeLabel.className = 'field-group__label';
  fontSizeLabel.textContent = copy.fontSizeLabel;
  const fontSizeInput = document.createElement('input');
  fontSizeInput.type = 'number';
  fontSizeInput.className = 'text-input';
  fontSizeInput.min = '8';
  fontSizeInput.max = '72';
  fontSizeInput.value = String(activeFontSize);
  fontSizeInput.setAttribute('data-testid', 'edit-font-size');
  fontSizeInput.addEventListener('input', () => {
    activeFontSize = Math.max(8, Math.min(72, Number(fontSizeInput.value) || 18));
    const sel = getSelectedAnnotation();
    if (sel && sel.kind === 'text') {
      sel.fontSize = activeFontSize;
      drawStage();
    }
  });
  fontSizeRow.append(fontSizeLabel, fontSizeInput);

  textInput.addEventListener('input', () => {
    const sel = getSelectedAnnotation();
    if (sel && sel.kind === 'text') {
      sel.text = textInput.value;
      drawStage();
      renderAnnList();
    }
  });

  const addTextBtn = document.createElement('button');
  addTextBtn.type = 'button';
  addTextBtn.className = 'btn btn--secondary btn--sm';
  addTextBtn.setAttribute('data-testid', 'edit-add-text-btn');
  addTextBtn.textContent = copy.addTextBtn;
  addTextBtn.addEventListener('click', () => {
    insertTextAnnotation(0.14, 0.14);
  });

  textBox.append(textLabel, fontSizeRow, addTextBtn);

  // 圖片工具面板
  const imageBox = document.createElement('div');
  imageBox.className = 'edit-subpanel';
  imageBox.hidden = true;

  const imageLabel = document.createElement('p');
  imageLabel.className = 'field-group__label';
  imageLabel.textContent = copy.imageLabel;
  const imageInput = document.createElement('input');
  imageInput.type = 'file';
  imageInput.accept = 'image/png,image/jpeg,.png,.jpg,.jpeg';
  imageInput.setAttribute('data-testid', 'edit-image-input');
  imageInput.addEventListener('change', async () => {
    const f = imageInput.files?.[0];
    imageInput.value = '';
    if (!f) return;
    await handleUploadImage(f);
  });
  imageBox.append(imageLabel, imageInput);

  // 共用樣式：顏色與線寬
  const styleBox = document.createElement('div');
  styleBox.className = 'edit-subpanel';

  const colorRow = document.createElement('div');
  colorRow.className = 'sign-pen-toolbar';
  const swatchBtns: Array<{ btn: HTMLButtonElement; hex: string }> = [];
  for (const preset of PRESET_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn ${preset.cls}${preset.hex === activeColorHex ? ' swatch-btn--active' : ''}`;
    btn.title = preset.label;
    btn.setAttribute('aria-label', `顏色：${preset.label}`);
    btn.addEventListener('click', () => {
      setActiveColor(preset.hex);
    });
    swatchBtns.push({ btn, hex: preset.hex });
    colorRow.append(btn);
  }

  const colorPicker = document.createElement('input');
  colorPicker.type = 'color';
  colorPicker.className = 'color-input';
  colorPicker.value = activeColorHex;
  colorPicker.setAttribute('aria-label', '自訂顏色');
  colorPicker.setAttribute('data-testid', 'edit-color-input');
  colorPicker.addEventListener('input', () => {
    setActiveColor(colorPicker.value);
  });
  colorRow.append(colorPicker);

  const strokeLabel = document.createElement('label');
  strokeLabel.className = 'sign-width-label';
  strokeLabel.textContent = '線寬';
  const strokeInput = document.createElement('input');
  strokeInput.type = 'range';
  strokeInput.min = '1';
  strokeInput.max = '12';
  strokeInput.value = String(activeStrokeWidth);
  strokeInput.setAttribute('data-testid', 'edit-stroke-width');
  strokeInput.addEventListener('input', () => {
    activeStrokeWidth = Number(strokeInput.value);
    const sel = getSelectedAnnotation();
    if (sel && (sel.kind === 'rect' || sel.kind === 'line')) {
      sel.strokeWidth = activeStrokeWidth;
      drawStage();
    }
  });
  strokeLabel.append(strokeInput);
  styleBox.append(colorRow, strokeLabel);

  // 已新增標註清單
  const listSection = document.createElement('div');
  listSection.className = 'sign-placed-section';
  const listTitle = document.createElement('p');
  listTitle.className = 'field-group__label';
  listTitle.textContent = '已新增的標註項目';
  const annList = document.createElement('ul');
  annList.className = 'sign-placed-list';
  annList.setAttribute('data-testid', 'edit-ann-list');
  listSection.append(listTitle, annList);

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn--primary btn--lg';
  runBtn.setAttribute('data-testid', 'edit-run-btn');
  runBtn.disabled = true;
  runBtn.textContent = '套用標註並儲存 PDF';
  runBtn.addEventListener('click', () => {
    void handleSaveEditedPdf();
  });

  leftCol.append(toolSectionLabel, toolGrid, textBox, imageBox, styleBox, listSection, runBtn);

  // 右側畫布
  const rightCol = document.createElement('div');
  rightCol.className = 'sign-stage-col';
  const stageHint = document.createElement('p');
  stageHint.className = 'field-group__hint';
  stageHint.setAttribute('data-testid', 'edit-stage-hint');
  stageHint.textContent = '提示：點選頁面放置文字，或選擇矩形／線條／螢光標記後拖曳繪製；切回「選取／移動」可拖曳與拉角縮放。';

  const stageCanvas = document.createElement('canvas');
  stageCanvas.className = 'sign-stage-canvas';
  stageCanvas.width = 480;
  stageCanvas.height = 640;
  stageCanvas.setAttribute('data-testid', 'edit-stage-canvas');
  rightCol.append(stageHint, stageCanvas);

  editor.append(leftCol, rightCol);
  panel.append(toolbar, editor);
  shell.workspace.append(dropzone.element, panel);

  function getSelectedAnnotation(): EditAnnotation | null {
    return annotations.find((a) => a.id === selectedId) ?? null;
  }

  function setActiveColor(hex: string): void {
    activeColorHex = hex;
    colorPicker.value = hex;
    swatchBtns.forEach(({ btn, hex: h }) => {
      btn.classList.toggle('swatch-btn--active', h.toLowerCase() === hex.toLowerCase());
    });
    const sel = getSelectedAnnotation();
    if (sel && sel.kind !== 'image') {
      sel.colorHex = hex;
      drawStage();
    }
  }

  function setActiveTool(mode: EditToolMode): void {
    activeTool = mode;
    toolBtns.forEach((btn, id) => {
      btn.classList.toggle('segmented-btn--active', id === mode);
    });
    textBox.hidden = mode !== 'text' && getSelectedAnnotation()?.kind !== 'text';
    imageBox.hidden = mode !== 'image';
    styleBox.hidden = mode === 'image';

    if (mode === 'highlight') {
      setActiveColor('#facc15');
    } else if (mode === 'text' && activeColorHex === '#facc15') {
      setActiveColor('#b93125');
    }
  }

  function insertTextAnnotation(xRatio: number, yRatio: number): void {
    const content = textInput.value.trim() || '新增文字';
    const offset = (annotations.length % 5) * 0.03;
    const ann: EditAnnotation = {
      id: `edit-ann-${annSeq++}`,
      kind: 'text',
      pageNumber: currentPage,
      xRatio: Math.max(0.02, Math.min(0.75, xRatio + offset)),
      yRatio: Math.max(0.02, Math.min(0.88, yRatio + offset)),
      widthRatio: 0.34,
      heightRatio: 0.07,
      text: content,
      fontSize: activeFontSize,
      colorHex: activeColorHex,
      // 預留字元間距欄位（pt），供階段 5 表格對齊打字擴充
      characterSpacing: undefined,
    };
    annotations.push(ann);
    selectedId = ann.id;
    drawStage();
    renderAnnList();
  }

  async function handleUploadImage(file: File): Promise<void> {
    shell.clearAlerts();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = detectSupportedImageMime(bytes);
    if (!mime || (mime !== 'image/png' && mime !== 'image/jpeg')) {
      shell.pushAlert({
        variant: 'error',
        title: '圖片格式不支援',
        message: `「${file.name}」不是有效的 PNG 或 JPG 圖片。`,
        suggestion: '請選擇 PNG 或 JPG 圖片檔。',
      });
      return;
    }

    const safeCopy = new Uint8Array(bytes.byteLength);
    safeCopy.set(bytes);
    const blobUrl = URL.createObjectURL(new Blob([safeCopy], { type: mime }));
    try {
      const imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('圖片載入失敗'));
        el.src = blobUrl;
      });

      const assetId = `edit-img-${imgSeq++}`;
      imageAssets.set(assetId, {
        id: assetId,
        label: file.name,
        bytes,
        mimeType: mime,
        width: imgEl.naturalWidth || 200,
        height: imgEl.naturalHeight || 200,
        blobUrl,
        imgEl,
      });

      const pageW = stageCanvas.width || 480;
      const pageH = stageCanvas.height || 640;
      const widthRatio = 0.28;
      const heightRatio = Math.min(
        0.4,
        Math.max(
          0.06,
          (widthRatio * pageW * ((imgEl.naturalHeight || 200) / Math.max(1, imgEl.naturalWidth || 200))) /
            Math.max(1, pageH),
        ),
      );

      const ann: EditAnnotation = {
        id: `edit-ann-${annSeq++}`,
        kind: 'image',
        pageNumber: currentPage,
        xRatio: 0.35,
        yRatio: 0.35,
        widthRatio,
        heightRatio,
        assetId,
      };
      annotations.push(ann);
      selectedId = ann.id;
      setActiveTool('select');
      drawStage();
      renderAnnList();
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      const appErr = classifyPdfError(err, file.name);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    }
  }

  // 互動畫布 Pointer Events
  let dragMode: 'none' | 'move' | 'resize' | 'draw' = 'none';
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOrig = { xRatio: 0, yRatio: 0, widthRatio: 0, heightRatio: 0 };
  let drawingAnn: EditAnnotation | null = null;

  function visibleAnnotations(): EditAnnotation[] {
    return annotations.filter((a) => a.pageNumber === currentPage);
  }

  function getStageCoords(e: PointerEvent): { x: number; y: number } {
    const rect = stageCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * stageCanvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * stageCanvas.height,
    };
  }

  function getBoundingBoxPx(
    ann: EditAnnotation,
    w: number,
    h: number,
  ): { x: number; y: number; w: number; h: number } {
    if (ann.kind === 'line') {
      const x1 = ann.xRatio * w;
      const y1 = ann.yRatio * h;
      const x2 = (ann.xRatio + ann.widthRatio) * w;
      const y2 = (ann.yRatio + ann.heightRatio) * h;
      return {
        x: Math.min(x1, x2) - 6,
        y: Math.min(y1, y2) - 6,
        w: Math.max(16, Math.abs(x2 - x1) + 12),
        h: Math.max(16, Math.abs(y2 - y1) + 12),
      };
    }
    return {
      x: ann.xRatio * w,
      y: ann.yRatio * h,
      w: ann.widthRatio * w,
      h: ann.heightRatio * h,
    };
  }

  stageCanvas.addEventListener('pointerdown', (e) => {
    const { x, y } = getStageCoords(e);
    const w = Math.max(1, stageCanvas.width);
    const h = Math.max(1, stageCanvas.height);

    // 若為繪製形狀／線條／螢光標記模式
    if (
      activeTool === 'rect' ||
      activeTool === 'rect-fill' ||
      activeTool === 'line' ||
      activeTool === 'highlight'
    ) {
      const newAnn: EditAnnotation = {
        id: `edit-ann-${annSeq++}`,
        kind: activeTool,
        pageNumber: currentPage,
        xRatio: x / w,
        yRatio: y / h,
        widthRatio: 0.01,
        heightRatio: 0.01,
        colorHex: activeColorHex,
        strokeWidth: activeStrokeWidth,
        opacity: activeTool === 'highlight' ? 0.35 : 1,
      };
      annotations.push(newAnn);
      selectedId = newAnn.id;
      drawingAnn = newAnn;
      dragMode = 'draw';
      dragStartX = x;
      dragStartY = y;
      stageCanvas.setPointerCapture(e.pointerId);
      drawStage();
      renderAnnList();
      return;
    }

    if (activeTool === 'text') {
      insertTextAnnotation(x / w, y / h);
      return;
    }

    // select 模式：命中縮放控制點或項目本體
    const list = visibleAnnotations();
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const ann = list[i];
      const box = getBoundingBoxPx(ann, w, h);

      if (
        ann.kind !== 'line' &&
        Math.abs(x - (box.x + box.w)) <= 16 &&
        Math.abs(y - (box.y + box.h)) <= 16
      ) {
        selectedId = ann.id;
        dragMode = 'resize';
        dragStartX = x;
        dragStartY = y;
        dragOrig = {
          xRatio: ann.xRatio,
          yRatio: ann.yRatio,
          widthRatio: ann.widthRatio,
          heightRatio: ann.heightRatio,
        };
        stageCanvas.setPointerCapture(e.pointerId);
        syncSelectedControls(ann);
        drawStage();
        renderAnnList();
        return;
      }

      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        selectedId = ann.id;
        dragMode = 'move';
        dragStartX = x;
        dragStartY = y;
        dragOrig = {
          xRatio: ann.xRatio,
          yRatio: ann.yRatio,
          widthRatio: ann.widthRatio,
          heightRatio: ann.heightRatio,
        };
        stageCanvas.setPointerCapture(e.pointerId);
        syncSelectedControls(ann);
        drawStage();
        renderAnnList();
        return;
      }
    }

    selectedId = null;
    drawStage();
    renderAnnList();
  });

  stageCanvas.addEventListener('pointermove', (e) => {
    if (dragMode === 'none') return;
    const { x, y } = getStageCoords(e);
    const w = Math.max(1, stageCanvas.width);
    const h = Math.max(1, stageCanvas.height);

    if (dragMode === 'draw' && drawingAnn) {
      if (drawingAnn.kind === 'line') {
        drawingAnn.widthRatio = (x - dragStartX) / w;
        drawingAnn.heightRatio = (y - dragStartY) / h;
      } else {
        const minX = Math.min(dragStartX, x);
        const minY = Math.min(dragStartY, y);
        drawingAnn.xRatio = Math.max(0, minX / w);
        drawingAnn.yRatio = Math.max(0, minY / h);
        drawingAnn.widthRatio = Math.min(1 - drawingAnn.xRatio, Math.abs(x - dragStartX) / w);
        drawingAnn.heightRatio = Math.min(1 - drawingAnn.yRatio, Math.abs(y - dragStartY) / h);
      }
      drawStage();
      return;
    }

    const sel = getSelectedAnnotation();
    if (!sel) return;
    const dx = (x - dragStartX) / w;
    const dy = (y - dragStartY) / h;

    if (dragMode === 'move') {
      if (sel.kind === 'line') {
        sel.xRatio = Math.max(0, Math.min(0.98, dragOrig.xRatio + dx));
        sel.yRatio = Math.max(0, Math.min(0.98, dragOrig.yRatio + dy));
      } else {
        sel.xRatio = Math.max(0, Math.min(1 - sel.widthRatio, dragOrig.xRatio + dx));
        sel.yRatio = Math.max(0, Math.min(1 - sel.heightRatio, dragOrig.yRatio + dy));
      }
    } else if (dragMode === 'resize' && sel.kind !== 'line') {
      sel.widthRatio = Math.max(0.04, Math.min(1 - dragOrig.xRatio, dragOrig.widthRatio + dx));
      sel.heightRatio = Math.max(0.025, Math.min(1 - dragOrig.yRatio, dragOrig.heightRatio + dy));
    }

    drawStage();
  });

  const endDrag = () => {
    if (dragMode === 'draw' && drawingAnn) {
      // 若僅點擊未拖曳，給予合理預設大小避免看不見
      if (drawingAnn.kind === 'line') {
        if (Math.hypot(drawingAnn.widthRatio, drawingAnn.heightRatio) < 0.02) {
          drawingAnn.widthRatio = 0.25;
          drawingAnn.heightRatio = 0;
        }
      } else if (drawingAnn.widthRatio < 0.02 && drawingAnn.heightRatio < 0.02) {
        drawingAnn.widthRatio = drawingAnn.kind === 'highlight' ? 0.35 : 0.22;
        drawingAnn.heightRatio = drawingAnn.kind === 'highlight' ? 0.04 : 0.12;
      }
      drawingAnn = null;
      drawStage();
      renderAnnList();
    }
    dragMode = 'none';
  };
  stageCanvas.addEventListener('pointerup', endDrag);
  stageCanvas.addEventListener('pointercancel', endDrag);

  function syncSelectedControls(ann: EditAnnotation): void {
    if (ann.kind === 'text') {
      textBox.hidden = false;
      textInput.value = ann.text;
      fontSizeInput.value = String(ann.fontSize);
      activeFontSize = ann.fontSize;
    }
    if (ann.kind !== 'image') {
      activeColorHex = ann.colorHex;
      colorPicker.value = ann.colorHex;
    }
  }

  function drawStage(): void {
    const ctx = stageCanvas.getContext('2d');
    if (!ctx || !currentPageImg) return;

    const maxW = 560;
    const maxH = 700;
    const scale = Math.min(maxW / currentPageImg.width, maxH / currentPageImg.height);
    const dw = Math.max(1, Math.round(currentPageImg.width * scale));
    const dh = Math.max(1, Math.round(currentPageImg.height * scale));
    if (stageCanvas.width !== dw || stageCanvas.height !== dh) {
      stageCanvas.width = dw;
      stageCanvas.height = dh;
    }

    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(currentPageImg, 0, 0, dw, dh);

    const ptToPx = dh / Math.max(1, currentPagePtHeight);

    for (const ann of visibleAnnotations()) {
      ctx.save();
      if (ann.kind === 'text') {
        const pxSize = Math.max(8, ann.fontSize * ptToPx);
        ctx.font = `${pxSize}px "Noto Sans TC", sans-serif`;
        ctx.fillStyle = ann.colorHex;
        ctx.textBaseline = 'top';
        const lines = (ann.text || ' ').split(/\r?\n/);
        lines.forEach((line, idx) => {
          ctx.fillText(line, ann.xRatio * dw, ann.yRatio * dh + idx * pxSize * 1.3);
        });
      } else if (ann.kind === 'image') {
        const asset = imageAssets.get(ann.assetId);
        if (asset) {
          ctx.drawImage(
            asset.imgEl,
            ann.xRatio * dw,
            ann.yRatio * dh,
            ann.widthRatio * dw,
            ann.heightRatio * dh,
          );
        }
      } else if (ann.kind === 'rect') {
        ctx.strokeStyle = ann.colorHex;
        ctx.lineWidth = Math.max(1, ann.strokeWidth * ptToPx);
        ctx.globalAlpha = ann.opacity;
        ctx.strokeRect(
          ann.xRatio * dw,
          ann.yRatio * dh,
          ann.widthRatio * dw,
          ann.heightRatio * dh,
        );
      } else if (ann.kind === 'rect-fill' || ann.kind === 'highlight') {
        ctx.fillStyle = ann.colorHex;
        ctx.globalAlpha = ann.kind === 'highlight' ? 0.35 : ann.opacity;
        ctx.fillRect(
          ann.xRatio * dw,
          ann.yRatio * dh,
          ann.widthRatio * dw,
          ann.heightRatio * dh,
        );
      } else if (ann.kind === 'line') {
        ctx.strokeStyle = ann.colorHex;
        ctx.lineWidth = Math.max(1, ann.strokeWidth * ptToPx);
        ctx.globalAlpha = ann.opacity;
        ctx.beginPath();
        ctx.moveTo(ann.xRatio * dw, ann.yRatio * dh);
        ctx.lineTo((ann.xRatio + ann.widthRatio) * dw, (ann.yRatio + ann.heightRatio) * dh);
        ctx.stroke();
      }
      ctx.restore();

      if (ann.id === selectedId) {
        const box = getBoundingBoxPx(ann, dw, dh);
        ctx.save();
        ctx.strokeStyle = '#195d63';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        ctx.strokeRect(box.x, box.y, box.w, box.h);
        if (ann.kind !== 'line') {
          ctx.setLineDash([]);
          ctx.fillStyle = '#195d63';
          ctx.fillRect(box.x + box.w - 6, box.y + box.h - 6, 12, 12);
        }
        ctx.restore();
      }
    }
  }

  function describeAnnotation(ann: EditAnnotation): string {
    switch (ann.kind) {
      case 'text':
        return `文字「${ann.text.slice(0, 12) || '空白'}」`;
      case 'image':
        return `圖片`;
      case 'rect':
        return '空心矩形';
      case 'rect-fill':
        return '實心矩形';
      case 'line':
        return '線條';
      case 'highlight':
        return '螢光標記';
    }
  }

  function renderAnnList(): void {
    annList.replaceChildren();
    runBtn.disabled = isBusy || !fileBytes || annotations.length === 0;

    if (annotations.length === 0) {
      const li = document.createElement('li');
      li.className = 'sign-placed-list__empty';
      li.textContent = '尚未新增任何標註。請選擇上方工具並在右側頁面上操作。';
      annList.append(li);
      return;
    }

    annotations.forEach((ann, idx) => {
      const li = document.createElement('li');
      li.className =
        ann.id === selectedId ? 'sign-placed-item sign-placed-item--active' : 'sign-placed-item';

      const info = document.createElement('button');
      info.type = 'button';
      info.className = 'edit-ann-jump';
      info.textContent = `#${idx + 1} ${describeAnnotation(ann)} · 第 ${ann.pageNumber} 頁`;
      info.addEventListener('click', () => {
        selectedId = ann.id;
        syncSelectedControls(ann);
        if (ann.pageNumber !== currentPage) {
          void goToPage(ann.pageNumber);
        } else {
          drawStage();
          renderAnnList();
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--ghost btn--sm';
      delBtn.textContent = '刪除';
      delBtn.addEventListener('click', () => {
        annotations = annotations.filter((item) => item.id !== ann.id);
        if (selectedId === ann.id) selectedId = null;
        drawStage();
        renderAnnList();
      });

      li.append(info, delBtn);
      annList.append(li);
    });
  }

  let pageHeightByNum = new Map<number, number>();

  async function goToPage(pageNum: number): Promise<void> {
    if (!session) return;
    currentPage = Math.max(1, Math.min(totalPages, pageNum));
    currentPagePtHeight = pageHeightByNum.get(currentPage) ?? 842;
    pageIndicator.textContent = `第 ${currentPage} / ${totalPages} 頁`;
    prevPageBtn.disabled = currentPage <= 1;
    nextPageBtn.disabled = currentPage >= totalPages;

    const seq = ++renderSeq;
    const handle = session.renderPage(currentPage, 620);
    const blobUrl = await handle.promise;
    if (seq !== renderSeq || !blobUrl) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      return;
    }

    if (currentPageBlobUrl) {
      URL.revokeObjectURL(currentPageBlobUrl);
    }
    currentPageBlobUrl = blobUrl;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('預覽頁載入失敗'));
      el.src = blobUrl;
    });

    if (seq !== renderSeq) return;
    currentPageImg = img;
    drawStage();
    renderAnnList();
  }

  function clearResultPreviews(): void {
    for (const p of resultPreviews) URL.revokeObjectURL(p.blobUrl);
    resultPreviews = [];
  }

  function clearResources(): void {
    clearResultPreviews();
    if (currentPageBlobUrl) {
      URL.revokeObjectURL(currentPageBlobUrl);
      currentPageBlobUrl = null;
    }
    currentPageImg = null;
    for (const asset of imageAssets.values()) {
      URL.revokeObjectURL(asset.blobUrl);
    }
    imageAssets.clear();
    if (session) {
      void session.destroy();
      session = null;
    }
  }

  function resetTool(): void {
    clearResources();
    fileName = '';
    fileBytes = null;
    totalPages = 0;
    annotations = [];
    selectedId = null;
    panel.hidden = true;
    dropzone.element.hidden = false;
    shell.result.hidden = true;
    shell.result.replaceChildren();
    shell.clearAlerts();
    shell.setActiveStep(0);
  }

  async function loadPdfFile(file: File): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    clearResources();

    try {
      shell.setActiveStep(0);
      shell.progress.setVisible(true);
      shell.progress.setProgress(25, `正在開啟「${file.name}」...`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = await openPdfThumbnailSession(bytes, file.name, 'edit-src');

      fileName = file.name;
      fileBytes = bytes;
      session = opened.session;
      totalPages = opened.items.length;
      pageHeightByNum = new Map(opened.items.map((it) => [it.pageNumber, it.heightPt]));
      annotations = [];
      selectedId = null;

      summary.textContent = `${file.name} · 共 ${totalPages} 頁（${formatFileSize(bytes.byteLength)}）`;
      dropzone.element.hidden = true;
      panel.hidden = false;
      shell.setActiveStep(1);
      await goToPage(1);
      renderAnnList();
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
      renderAnnList();
    }
  }

  async function handleSaveEditedPdf(): Promise<void> {
    if (!fileBytes || isBusy || annotations.length === 0) return;
    isBusy = true;
    runBtn.disabled = true;
    shell.clearAlerts();
    shell.result.hidden = true;
    shell.result.replaceChildren();
    clearResultPreviews();

    try {
      shell.setActiveStep(2);
      shell.progress.setVisible(true);
      shell.progress.setProgress(10, '正在背景寫入標註內容...');

      const assetList: EditImageAsset[] = Array.from(imageAssets.values()).map((a) => ({
        id: a.id,
        bytes: a.bytes,
        mimeType: a.mimeType,
      }));

      const result = await runEditPdfInWorker(
        { name: fileName, bytes: fileBytes },
        annotations,
        assetList,
        (p) => shell.progress.setProgress(p.percent, p.label),
      );

      shell.progress.setProgress(96, '正在產生編輯後結果預覽...');
      resultPreviews = await renderPreviewStrip(result.bytes, 6, 130);

      const base = fileName.replace(/\.pdf$/i, '');
      const downloadPanel = createDownloadPanel({
        bytes: result.bytes,
        defaultFileName: sanitizeOutputFilename(`${base}_已編輯.pdf`),
        pageCount: result.pageCount,
        summaryText: `已寫入 ${result.appliedCount} 項標註，共 ${result.pageCount} 頁（${formatFileSize(result.bytes.byteLength)}）`,
        previews: resultPreviews,
        onReset: resetTool,
      });

      shell.result.replaceChildren(downloadPanel);
      shell.result.hidden = false;
      shell.setActiveStep(3);
      shell.pushAlert({
        variant: 'success',
        title: '編輯標註完成',
        message: `已於本機完成 ${result.appliedCount} 項標註疊加，原檔文字與版面保持完整。`,
      });
    } catch (err) {
      const appErr = err instanceof PdfAppError ? err : classifyPdfError(err, fileName);
      shell.pushAlert({
        variant: 'error',
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
      });
    } finally {
      isBusy = false;
      shell.progress.setVisible(false);
      renderAnnList();
    }
  }

  return {
    element: shell.page,
    cleanup: () => {
      renderSeq += 1;
      clearResources();
      stageCanvas.width = 0;
      stageCanvas.height = 0;
    },
  };
}
