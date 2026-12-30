import { UI_COPY } from '../content/ui-copy';
import {
  sanitizeJpgFilename,
  sanitizeZipFilename,
  triggerFileDownload,
  type DownloadMimeType,
} from '../lib/download';
import { formatFileSize, sanitizeOutputFilename } from '../lib/pdf-validation';
import type { PageThumbnailItem } from '../lib/pdfjs';
import { createIcon } from './icons';

export interface DownloadPanelData {
  bytes: Uint8Array;
  defaultFileName: string;
  mimeType?: DownloadMimeType;
  pageCount: number;
  summaryText: string;
  previews?: PageThumbnailItem[];
  imagePreviewUrl?: string;
  zipFileList?: Array<{ name: string; pageCount?: number; byteLength: number }>;
  onReset: () => void;
}

/**
 * 共用處理完成與下載元件（支援 PDF、ZIP 與 JPG，可自訂中文檔名、結果預覽或清單）
 */
export function createDownloadPanel(data: DownloadPanelData): HTMLElement {
  const mimeType: DownloadMimeType = data.mimeType ?? 'application/pdf';
  const isZip = mimeType === 'application/zip';
  const isJpg = mimeType === 'image/jpeg';

  const panel = document.createElement('section');
  panel.className = 'download-panel';
  panel.setAttribute('data-testid', 'download-panel');

  const badge = document.createElement('div');
  badge.className = 'download-panel__badge';
  badge.append(createIcon('check', 'icon icon--sm'));
  const badgeText = document.createElement('span');
  badgeText.textContent = UI_COPY.common.downloadPanel.badge;
  badge.append(badgeText);

  const heading = document.createElement('h2');
  heading.className = 'download-panel__title';
  heading.textContent = isZip
    ? UI_COPY.common.downloadPanel.titleZip
    : isJpg
      ? UI_COPY.common.downloadPanel.titleJpg
      : UI_COPY.common.downloadPanel.titlePdf;

  const summary = document.createElement('p');
  summary.className = 'download-panel__summary';
  summary.textContent = data.summaryText;

  const metaRow = document.createElement('div');
  metaRow.className = 'download-panel__meta';

  if (isZip && data.zipFileList) {
    const allPdf = data.zipFileList.every((f) => f.name.toLowerCase().endsWith('.pdf'));
    const countChip = document.createElement('span');
    countChip.className = 'meta-chip';
    countChip.textContent = allPdf
      ? `內含 ${data.zipFileList.length} 份 PDF`
      : `內含 ${data.zipFileList.length} 個檔案`;
    metaRow.append(countChip);
  }

  const pageChip = document.createElement('span');
  pageChip.className = 'meta-chip';
  pageChip.textContent = `共 ${data.pageCount} 頁`;

  const sizeChip = document.createElement('span');
  sizeChip.className = 'meta-chip';
  sizeChip.textContent = `檔案大小 ${formatFileSize(data.bytes.byteLength)}`;
  metaRow.append(pageChip, sizeChip);

  const fieldGroup = document.createElement('div');
  fieldGroup.className = 'field-group';
  const label = document.createElement('label');
  label.className = 'field-group__label';
  label.htmlFor = 'download-filename-input';
  label.textContent = UI_COPY.common.downloadPanel.filenameLabel;

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'download-filename-input';
  nameInput.className = 'text-input';
  nameInput.value = isZip
    ? sanitizeZipFilename(data.defaultFileName)
    : isJpg
      ? sanitizeJpgFilename(data.defaultFileName)
      : sanitizeOutputFilename(data.defaultFileName);
  fieldGroup.append(label, nameInput);

  const actions = document.createElement('div');
  actions.className = 'download-panel__actions';

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.className = 'btn btn--primary btn--lg';
  downloadBtn.setAttribute('data-testid', 'download-btn');
  downloadBtn.append(createIcon('download', 'icon icon--sm'));
  const dlLabel = document.createElement('span');
  dlLabel.textContent = isZip
    ? UI_COPY.common.downloadPanel.downloadZipBtn
    : isJpg
      ? UI_COPY.common.downloadPanel.downloadJpgBtn
      : UI_COPY.common.downloadPanel.downloadPdfBtn;
  downloadBtn.append(dlLabel);

  const feedback = document.createElement('p');
  feedback.className = 'download-panel__feedback';
  feedback.setAttribute('aria-live', 'polite');

  downloadBtn.addEventListener('click', () => {
    const finalName = triggerFileDownload(
      data.bytes,
      nameInput.value || data.defaultFileName,
      mimeType,
    );
    nameInput.value = finalName;
    feedback.textContent = `已開始下載「${finalName}」。`;
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn--secondary';
  resetBtn.textContent = UI_COPY.common.downloadPanel.resetBtn;
  resetBtn.addEventListener('click', () => {
    data.onReset();
  });

  actions.append(downloadBtn, resetBtn);
  panel.append(badge, heading, summary, metaRow);

  if (isZip && data.zipFileList && data.zipFileList.length > 0) {
    const listWrap = document.createElement('div');
    listWrap.className = 'result-preview';

    const listTitle = document.createElement('p');
    listTitle.className = 'result-preview__label';
    listTitle.textContent = `ZIP 檔案內容清單（共 ${data.zipFileList.length} 份）`;

    const ul = document.createElement('ul');
    ul.className = 'zip-file-list';
    for (const f of data.zipFileList) {
      const li = document.createElement('li');
      li.className = 'zip-file-list__item';
      const n = document.createElement('span');
      n.textContent = f.name;
      const m = document.createElement('span');
      m.className = 'zip-file-list__meta';
      m.textContent =
        f.pageCount !== undefined
          ? `${f.pageCount} 頁 · ${formatFileSize(f.byteLength)}`
          : formatFileSize(f.byteLength);
      li.append(n, m);
      ul.append(li);
    }
    listWrap.append(listTitle, ul);
    panel.append(listWrap);
  } else if (isJpg && data.imagePreviewUrl) {
    const previewSection = document.createElement('div');
    previewSection.className = 'result-preview';
    const previewHeading = document.createElement('p');
    previewHeading.className = 'result-preview__label';
    previewHeading.textContent = UI_COPY.common.downloadPanel.singleImgPreviewLabel;
    const img = document.createElement('img');
    img.src = data.imagePreviewUrl;
    img.alt = UI_COPY.common.downloadPanel.singleImgPreviewAlt;
    img.className = 'result-preview__single-img';
    previewSection.append(previewHeading, img);
    panel.append(previewSection);
  } else if (data.previews && data.previews.length > 0) {
    const previewSection = document.createElement('div');
    previewSection.className = 'result-preview';

    const previewHeading = document.createElement('p');
    previewHeading.className = 'result-preview__label';
    previewHeading.textContent =
      data.pageCount > data.previews.length
        ? `處理結果預覽（顯示前 ${data.previews.length} 頁，共 ${data.pageCount} 頁）`
        : `處理結果預覽（共 ${data.pageCount} 頁）`;

    const grid = document.createElement('div');
    grid.className = 'result-preview__grid';

    for (const thumb of data.previews) {
      const card = document.createElement('figure');
      card.className = 'result-preview__card';
      const img = document.createElement('img');
      img.src = thumb.blobUrl;
      img.alt = `第 ${thumb.pageNumber} 頁預覽`;
      img.className = 'result-preview__img';

      const cap = document.createElement('figcaption');
      cap.className = 'result-preview__caption';
      cap.textContent =
        thumb.rotation !== 0
          ? `第 ${thumb.pageNumber} 頁（${thumb.rotation}°）`
          : `第 ${thumb.pageNumber} 頁`;

      card.append(img, cap);
      grid.append(card);
    }

    previewSection.append(previewHeading, grid);
    panel.append(previewSection);
  }

  panel.append(fieldGroup, actions, feedback);
  return panel;
}
