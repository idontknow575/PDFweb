import { UI_COPY } from '../content/ui-copy';
import { createIcon } from './icons';

export interface FileDropzoneOptions {
  accept?: string;
  multiple?: boolean;
  title?: string;
  subtitle?: string;
  buttonText?: string;
  compact?: boolean;
  onFiles: (files: File[]) => void;
}

export interface FileDropzoneController {
  element: HTMLElement;
  input: HTMLInputElement;
  setDisabled: (disabled: boolean) => void;
}

/**
 * 共用拖曳／點擊檔案選擇元件（支援桌機拖曳、鍵盤操作與手機選檔）
 */
export function createFileDropzone(options: FileDropzoneOptions): FileDropzoneController {
  const accept =
    options.accept && options.accept.trim().length > 0 ? options.accept : '.pdf,application/pdf';
  const multiple = options.multiple ?? true;

  const zone = document.createElement('div');
  zone.className = options.compact ? 'dropzone dropzone--compact' : 'dropzone';

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.setAttribute('accept', accept);
  input.multiple = multiple;
  input.className = 'sr-only';
  input.setAttribute('data-testid', 'file-input');

  const iconWrap = document.createElement('div');
  iconWrap.className = 'dropzone__icon';
  iconWrap.append(createIcon('upload', 'icon icon--lg'));

  const titleEl = document.createElement('p');
  titleEl.className = 'dropzone__title';
  titleEl.textContent = options.title ?? UI_COPY.common.dropzone.title;

  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'dropzone__subtitle';
  subtitleEl.textContent = options.subtitle ?? UI_COPY.common.dropzone.subtitle;

  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'btn btn--primary';
  triggerBtn.textContent = options.buttonText ?? UI_COPY.common.dropzone.buttonText;
  triggerBtn.setAttribute('aria-label', options.title ?? UI_COPY.common.dropzone.ariaLabel);

  let disabled = false;

  const openPicker = () => {
    if (disabled) return;
    input.click();
  };

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openPicker();
  });

  zone.addEventListener('click', (e) => {
    // 避免與內層按鈕重複觸發；點選拖曳區其餘空白處仍可直接選檔
    if (e.target === triggerBtn || triggerBtn.contains(e.target as Node)) return;
    openPicker();
  });

  input.addEventListener('change', () => {
    if (disabled) return;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length > 0) {
      options.onFiles(files);
    }
  });

  let dragCounter = 0;
  zone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (disabled) return;
    dragCounter += 1;
    zone.classList.add('dropzone--active');
  });

  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (disabled) return;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  });

  zone.addEventListener('dragleave', () => {
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) {
      zone.classList.remove('dropzone--active');
    }
  });

  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    zone.classList.remove('dropzone--active');
    if (disabled) return;
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length > 0) {
      options.onFiles(multiple ? files : files.slice(0, 1));
    }
  });

  zone.append(input, iconWrap, titleEl, subtitleEl, triggerBtn);

  return {
    element: zone,
    input,
    setDisabled(next: boolean) {
      disabled = next;
      input.disabled = next;
      triggerBtn.disabled = next;
      zone.classList.toggle('dropzone--disabled', next);
    },
  };
}
