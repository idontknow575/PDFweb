import { routeIdToPath, type ToolRouteId } from '../config/site';
import { SEO_COPY } from '../content/seo-copy';

/**
 * 工具頁底部極簡 SEO 區塊（置於操作區與下載結果下方，不干擾首屏操作）：
 * 1. 常見問題（沿用隱私頁一致的 <details> 折疊卡片）
 * 2. 相關工具（3 顆真實 <a href="/.../"> 連結，供使用者探索與搜尋引擎建立站內連結）
 */
export function createToolSeoSection(route: ToolRouteId): HTMLElement {
  const seo = SEO_COPY[route];

  const section = document.createElement('section');
  section.className = 'tool-seo';
  section.setAttribute('aria-label', `${seo.name}常見問題與相關工具`);
  section.setAttribute('data-testid', 'tool-seo-section');

  // 1. 常見問題（折疊卡片）
  if (seo.faqs.length > 0) {
    const faqBlock = document.createElement('div');
    faqBlock.className = 'tool-seo__block';

    const faqHeading = document.createElement('h2');
    faqHeading.className = 'tool-seo__heading';
    faqHeading.textContent = '常見問題';

    const faqList = document.createElement('div');
    faqList.className = 'tool-seo__faq-list';
    faqList.setAttribute('data-testid', 'tool-seo-faqs');

    for (const item of seo.faqs) {
      const details = document.createElement('details');
      details.className = 'verify-details tool-seo__faq';

      const summary = document.createElement('summary');
      summary.className = 'verify-details__summary';
      summary.textContent = item.question;

      const body = document.createElement('div');
      body.className = 'verify-details__body';

      const ans = document.createElement('p');
      ans.className = 'tool-seo__answer';
      ans.textContent = item.answer;

      body.append(ans);
      details.append(summary, body);
      faqList.append(details);
    }

    faqBlock.append(faqHeading, faqList);
    section.append(faqBlock);
  }

  // 2. 相關工具（3 個精簡橫向連結鈕）
  if (seo.relatedTools.length > 0) {
    const relBlock = document.createElement('div');
    relBlock.className = 'tool-seo__block';

    const relHeading = document.createElement('h2');
    relHeading.className = 'tool-seo__heading';
    relHeading.textContent = '相關工具';

    const relNav = document.createElement('nav');
    relNav.className = 'tool-seo__related';
    relNav.setAttribute('aria-label', '相關工具');
    relNav.setAttribute('data-testid', 'tool-seo-related');

    for (const targetRoute of seo.relatedTools) {
      const targetSeo = SEO_COPY[targetRoute];
      const link = document.createElement('a');
      link.className = 'tool-seo__link';
      link.href = routeIdToPath(targetRoute);
      link.setAttribute('data-testid', `related-tool-${targetRoute}`);

      const label = document.createElement('span');
      label.className = 'tool-seo__link-title';
      label.textContent = targetSeo.name;

      const arrow = document.createElement('span');
      arrow.className = 'tool-seo__link-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';

      link.append(label, arrow);
      relNav.append(link);
    }

    relBlock.append(relHeading, relNav);
    section.append(relBlock);
  }

  return section;
}
