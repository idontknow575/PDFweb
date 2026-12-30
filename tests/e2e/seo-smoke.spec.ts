import { expect, test } from '@playwright/test';

test.describe('Edit PDF — 技術 SEO、正式路徑與靜態預渲染冒煙驗證', () => {
  test('首頁、正式工具路徑與舊 Hash 自動導向：正常渲染、含底部 FAQ／相關連結、零錯誤零外連零 CSP 違規', async ({
    page,
    context,
    baseURL,
  }) => {
    const allowedOrigin = new URL(baseURL!).origin;
    const externalRequests: string[] = [];
    const failedResponses: Array<{ url: string; status: number }> = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    context.on('request', (req) => {
      const url = req.url();
      const ok =
        url.startsWith(allowedOrigin) || url.startsWith('blob:') || url.startsWith('data:');
      if (!ok) externalRequests.push(url);
    });
    context.on('response', (res) => {
      if (res.status() >= 400) {
        failedResponses.push({ url: res.url(), status: res.status() });
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
      window.addEventListener('securitypolicyviolation', (e) => {
        (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
          `${e.violatedDirective}: ${e.blockedURI}`,
        );
      });
    });

    // 1. 直接開啟首頁 /
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('tool-card-id-copy')).toHaveAttribute('href', '/id-copy/');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/$/,
    );

    // 2. 直接開啟正式路徑 /id-copy/（不執行任何 PDF 檔案處理）
    await page.goto('/id-copy/', { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(/\/id-copy\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('證件影本');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/id-copy\/$/,
    );

    // 確認底部常見問題（<details>）與相關工具真實 <a> 連結存在且可展開
    const seoSection = page.getByTestId('tool-seo-section');
    await expect(seoSection).toBeVisible();
    const faqDetails = seoSection.locator('details.tool-seo__faq');
    await expect(faqDetails.first()).toBeVisible();
    await faqDetails.first().locator('summary').click();
    await expect(faqDetails.first()).toHaveAttribute('open', '');

    const relatedLinks = page.getByTestId('tool-seo-related').locator('a');
    await expect(relatedLinks).toHaveCount(3);
    const firstRelHref = await relatedLinks.first().getAttribute('href');
    expect(firstRelHref).toMatch(/^\/[a-z-]+\/$/);

    // 3. 開啟舊 Hash 網址 /#/id-copy，確認自動以 replaceState 導向 /id-copy/
    await page.goto('/#/id-copy', { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(/\/id-copy\/$/);
    expect(page.url()).not.toContain('#');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('證件影本');
    await expect(page.getByTestId('tool-seo-section')).toBeVisible();

    // 4. 嚴格驗證零外連、零 404/5xx、零 Console/Page 錯誤、零 CSP 違規
    const cspViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations ?? [],
    );
    expect(externalRequests).toEqual([]);
    expect(failedResponses).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(cspViolations).toEqual([]);
  });
});
