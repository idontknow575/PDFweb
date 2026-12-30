import { TOOL_CATEGORIES, TOOLS } from '../config/tools';
import { createIcon } from '../components/icons';
import { UI_COPY } from '../content/ui-copy';
import type { ToolDefinition } from '../types/pdf';

function createToolCard(tool: ToolDefinition): HTMLElement {
  const isReady = tool.status === 'ready';
  const card = document.createElement(isReady ? 'a' : 'article');
  card.className = isReady ? 'tool-card tool-card--ready' : 'tool-card tool-card--planned';

  if (isReady && card instanceof HTMLAnchorElement) {
    card.href = tool.route;
    card.setAttribute('data-testid', `tool-card-${tool.id}`);
  } else {
    card.setAttribute('aria-disabled', 'true');
  }

  const head = document.createElement('div');
  head.className = 'tool-card__head';

  const iconBox = document.createElement('div');
  iconBox.className = 'tool-card__icon';
  iconBox.append(createIcon(tool.icon, 'icon icon--md'));

  head.append(iconBox);
  if (!isReady && tool.stageLabel) {
    const badge = document.createElement('span');
    badge.className = 'stage-badge stage-badge--planned';
    badge.textContent = tool.stageLabel;
    head.append(badge);
  }

  const title = document.createElement('h3');
  title.className = 'tool-card__title';
  title.textContent = tool.name;

  const desc = document.createElement('p');
  desc.className = 'tool-card__desc';
  desc.textContent = tool.description;

  card.append(head, title, desc);

  if (isReady) {
    const action = document.createElement('span');
    action.className = 'tool-card__cta';
    action.textContent = UI_COPY.home.cardCta;
    card.append(action);
  }

  return card;
}

/** 本地 inline SVG：深墨綠襯線大寫 Y，置於與其他工具卡片相同的淺綠圓角底塊中 */
function createAuthorBlogIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'blog-y-icon');

  const letterY = document.createElementNS(ns, 'path');
  letterY.setAttribute(
    'd',
    'M 5.5 5.5 H 14.0 V 7.4 H 11.7 L 16.2 16.0 L 20.8 7.4 H 18.4 V 5.5 H 26.5 V 7.4 H 23.5 L 17.7 18.0 V 25.0 H 20.8 V 26.8 H 11.2 V 25.0 H 14.3 V 18.0 L 8.4 7.4 H 5.5 Z',
  );
  letterY.setAttribute('fill', 'currentColor');

  svg.append(letterY);
  return svg;
}

/** 本地 inline SVG：深墨綠 GitHub 圖示（零外部請求） */
function createGithubIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon icon--md');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z',
  );
  path.setAttribute('fill', 'currentColor');

  svg.append(path);
  return svg;
}

function createExternalCard(options: {
  testId: string;
  href: string;
  title: string;
  description: string;
  cta: string;
  icon: SVGSVGElement;
}): HTMLAnchorElement {
  const card = document.createElement('a');
  card.className = 'tool-card tool-card--ready';
  card.href = options.href;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';
  card.setAttribute('data-testid', options.testId);

  const head = document.createElement('div');
  head.className = 'tool-card__head';

  const iconBox = document.createElement('div');
  iconBox.className = 'tool-card__icon';
  iconBox.append(options.icon);
  head.append(iconBox);

  const title = document.createElement('h3');
  title.className = 'tool-card__title';
  title.textContent = options.title;

  const desc = document.createElement('p');
  desc.className = 'tool-card__desc';
  desc.textContent = options.description;

  const action = document.createElement('span');
  action.className = 'tool-card__cta';
  action.textContent = options.cta;

  card.append(head, title, desc, action);
  return card;
}

export function renderHomePage(): { element: HTMLElement; cleanup?: () => void } {
  const page = document.createElement('div');
  page.className = 'page-home';

  const hero = document.createElement('section');
  hero.className = 'hero';

  const heroBadge = document.createElement('div');
  heroBadge.className = 'hero__eyebrow';
  heroBadge.append(createIcon('shield', 'icon icon--sm'));
  const badgeSpan = document.createElement('span');
  badgeSpan.textContent = UI_COPY.home.eyebrow;
  heroBadge.append(badgeSpan);

  const heroTitle = document.createElement('h1');
  heroTitle.className = 'hero__title';
  heroTitle.textContent = UI_COPY.home.title;

  const heroLead = document.createElement('p');
  heroLead.className = 'hero__lead';
  heroLead.textContent = UI_COPY.home.lead;

  const heroActions = document.createElement('div');
  heroActions.className = 'hero__actions';

  const privacyLink = document.createElement('a');
  privacyLink.href = '/privacy/';
  privacyLink.className = 'btn btn--secondary btn--lg';
  privacyLink.textContent = UI_COPY.home.privacyCta;

  heroActions.append(privacyLink);
  hero.append(heroBadge, heroTitle, heroLead, heroActions);
  page.append(hero);

  for (const category of TOOL_CATEGORIES) {
    const section = document.createElement('section');
    section.className = 'tool-section';
    section.setAttribute('aria-labelledby', `cat-${category.id}`);

    const sectionHeader = document.createElement('div');
    sectionHeader.className = 'tool-section__header';

    const h2 = document.createElement('h2');
    h2.id = `cat-${category.id}`;
    h2.className = 'tool-section__title';
    h2.textContent = category.name;

    const sub = document.createElement('p');
    sub.className = 'tool-section__subtitle';
    sub.textContent = category.subtitle;

    sectionHeader.append(h2, sub);

    const grid = document.createElement('div');
    grid.className = 'tool-grid';

    const categoryTools = TOOLS.filter((t) => t.category === category.id);
    for (const tool of categoryTools) {
      grid.append(createToolCard(tool));
    }
    if (category.id === 'advanced') {
      const { authorBlog, github } = UI_COPY.home.externalCards;
      grid.append(
        createExternalCard({
          testId: 'tool-card-ykkm-blog',
          href: authorBlog.url,
          title: authorBlog.title,
          description: authorBlog.description,
          cta: authorBlog.cta,
          icon: createAuthorBlogIcon(),
        }),
        createExternalCard({
          testId: 'tool-card-github',
          href: github.url,
          title: github.title,
          description: github.description,
          cta: github.cta,
          icon: createGithubIcon(),
        }),
      );
    }

    section.append(sectionHeader, grid);
    page.append(section);
  }

  return { element: page };
}
