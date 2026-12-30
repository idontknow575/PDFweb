import { UI_COPY } from '../content/ui-copy';
import { createAlertBanner, type AlertItem } from './alert-banner';
import { createIcon } from './icons';
import { createProgressBar, type ProgressBarController } from './progress-bar';

export interface ToolShellOptions {
  icon: string;
  title: string;
  description: string;
  steps?: [string, string, string, string];
}

export interface ToolShell {
  page: HTMLElement;
  alerts: HTMLElement;
  progress: ProgressBarController;
  workspace: HTMLElement;
  result: HTMLElement;
  setActiveStep: (index: number) => void;
  pushAlert: (alert: AlertItem) => void;
  clearAlerts: () => void;
}

export function createToolShell(options: ToolShellOptions): ToolShell {
  const page = document.createElement('div');
  page.className = 'page-tool';

  const header = document.createElement('header');
  header.className = 'tool-header';

  const backLink = document.createElement('a');
  backLink.href = '#/';
  backLink.className = 'back-link';
  backLink.append(createIcon('back', 'icon icon--sm'));
  const backText = document.createElement('span');
  backText.textContent = UI_COPY.common.backHome;
  backLink.append(backText);

  const titleRow = document.createElement('div');
  titleRow.className = 'tool-header__title-row';

  const titleIcon = document.createElement('div');
  titleIcon.className = 'tool-header__icon';
  titleIcon.append(createIcon(options.icon, 'icon icon--md'));

  const titleBlock = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'tool-header__title';
  h1.textContent = options.title;

  const desc = document.createElement('p');
  desc.className = 'tool-header__desc';
  desc.textContent = options.description;

  titleBlock.append(h1, desc);
  titleRow.append(titleIcon, titleBlock);
  header.append(backLink, titleRow);

  const stepper = document.createElement('ol');
  stepper.className = 'stepper';
  const labels = options.steps ?? UI_COPY.common.defaultSteps;
  const stepEls = labels.map((label) => {
    const li = document.createElement('li');
    li.className = 'stepper__item';
    li.textContent = label;
    stepper.append(li);
    return li;
  });

  function setActiveStep(stepIndex: number): void {
    stepEls.forEach((el, idx) => {
      el.classList.toggle('stepper__item--active', idx === stepIndex);
      el.classList.toggle('stepper__item--done', idx < stepIndex);
    });
  }

  const alerts = document.createElement('div');
  alerts.className = 'alerts-stack';
  alerts.setAttribute('data-testid', 'alerts-stack');

  const progress = createProgressBar(UI_COPY.common.progressPreparing);

  const workspace = document.createElement('div');
  workspace.className = 'tool-workspace';

  const result = document.createElement('div');
  result.className = 'tool-result';
  result.hidden = true;

  page.append(header, stepper, alerts, progress.element, workspace, result);
  setActiveStep(0);

  return {
    page,
    alerts,
    progress,
    workspace,
    result,
    setActiveStep,
    pushAlert(alert: AlertItem) {
      alerts.append(createAlertBanner(alert, () => {}));
    },
    clearAlerts() {
      alerts.replaceChildren();
    },
  };
}
