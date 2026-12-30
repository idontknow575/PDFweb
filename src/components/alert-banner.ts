import { UI_COPY } from '../content/ui-copy';

export type AlertVariant = 'error' | 'warning' | 'info' | 'success';

export interface AlertItem {
  variant: AlertVariant;
  title: string;
  message: string;
  suggestion?: string;
}

export function createAlertBanner(item: AlertItem, onDismiss?: () => void): HTMLElement {
  const box = document.createElement('div');
  box.className = `alert alert--${item.variant}`;
  box.setAttribute('role', item.variant === 'error' ? 'alert' : 'status');

  const body = document.createElement('div');
  body.className = 'alert__body';

  const titleEl = document.createElement('strong');
  titleEl.className = 'alert__title';
  titleEl.textContent = item.title;

  const msgEl = document.createElement('p');
  msgEl.className = 'alert__message';
  msgEl.textContent = item.message;

  body.append(titleEl, msgEl);

  if (item.suggestion) {
    const sugEl = document.createElement('p');
    sugEl.className = 'alert__suggestion';
    sugEl.textContent = `${UI_COPY.common.alertSuggestionPrefix}${item.suggestion}`;
    body.append(sugEl);
  }

  box.append(body);

  if (onDismiss) {
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'alert__close';
    closeBtn.setAttribute('aria-label', UI_COPY.common.alertDismissAria);
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      box.remove();
      onDismiss();
    });
    box.append(closeBtn);
  }

  return box;
}
