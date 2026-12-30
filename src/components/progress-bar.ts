import { UI_COPY } from '../content/ui-copy';

export interface ProgressBarController {
  element: HTMLElement;
  setProgress: (percent: number, label: string) => void;
  setVisible: (visible: boolean) => void;
}

/**
 * 共用進度顯示元件（使用原生 <progress> 元素，無內聯樣式，符合嚴格 CSP）
 */
export function createProgressBar(initialLabel: string = UI_COPY.common.progressWorking): ProgressBarController {
  const wrapper = document.createElement('div');
  wrapper.className = 'progress-box';
  wrapper.hidden = true;
  wrapper.setAttribute('role', 'status');
  wrapper.setAttribute('aria-live', 'polite');

  const header = document.createElement('div');
  header.className = 'progress-box__header';

  const labelEl = document.createElement('span');
  labelEl.className = 'progress-box__label';
  labelEl.textContent = initialLabel;

  const pctEl = document.createElement('span');
  pctEl.className = 'progress-box__percent';
  pctEl.textContent = '0%';

  header.append(labelEl, pctEl);

  const bar = document.createElement('progress');
  bar.className = 'progress-box__bar';
  bar.max = 100;
  bar.value = 0;

  wrapper.append(header, bar);

  return {
    element: wrapper,
    setProgress(percent: number, label: string) {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      bar.value = clamped;
      labelEl.textContent = label;
      pctEl.textContent = `${clamped}%`;
    },
    setVisible(visible: boolean) {
      wrapper.hidden = !visible;
    },
  };
}
