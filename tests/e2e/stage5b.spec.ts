import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;

test.beforeAll(async () => {
  fixtures = await generateTestFixtures();
});

async function inspectPdf(bytes: Uint8Array) {
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await task.promise;
  try {
    const pages: Array<{ width: number; height: number; text: string }> = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      pages.push({
        width: vp.width,
        height: vp.height,
        text: tc.items
          .map((it) => ('str' in it ? it.str : ''))
          .join('')
          .replace(/\s+/g, ''),
      });
    }
    return { numPages: doc.numPages, pages };
  } finally {
    await task.destroy();
  }
}

function attachAudit(page: Page, context: BrowserContext, allowedOrigin: string) {
  const requests: Array<{ url: string; method: string; postData: string | null }> = [];
  const failedResponses: Array<{ url: string; status: number }> = [];
  const pageErrors: string[] = [];

  context.on('request', (req) => {
    requests.push({ url: req.url(), method: req.method(), postData: req.postData() });
  });
  context.on('response', (res) => {
    if (res.status() >= 400) {
      failedResponses.push({ url: res.url(), status: res.status() });
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  return {
    async initCsp() {
      await page.addInitScript(() => {
        (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
        window.addEventListener('securitypolicyviolation', (e) => {
          (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
            `${e.violatedDirective}: ${e.blockedURI}`,
          );
        });
      });
    },
    async assertClean() {
      const csp = await page.evaluate(
        () => (window as unknown as { __cspViolations: string[] }).__cspViolations ?? [],
      );
      expect(csp).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedResponses).toEqual([]);
      for (const req of requests) {
        const ok =
          req.url.startsWith(allowedOrigin) ||
          req.url.startsWith('blob:') ||
          req.url.startsWith('data:');
        expect(ok, `Unexpected external request: ${req.url}`).toBe(true);
        expect(req.method, `Unexpected upload method: ${req.method} ${req.url}`).toBe('GET');
        expect(req.postData).toBeNull();
      }
    },
  };
}

test.describe('紙墨 PDF — 階段 5B 生活辦件端到端測試', () => {
  test('首頁分類順序正確、移除「已開放使用」標籤、並顯示 Ykkm\'s Blog 本地 SVG 卡片（0 外部請求）', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/');

    // 驗證分類順序：頁面操作 -> 轉換與填寫 -> 生活辦件 -> 檔案處理 -> 進階功能
    const headings = await page.locator('.tool-section__title').allTextContents();
    expect(headings).toEqual(['頁面操作', '轉換與填寫', '生活辦件', '檔案處理', '進階功能']);

    await expect(page.getByTestId('tool-card-id-copy')).toBeVisible();
    await expect(page.getByTestId('tool-card-packet')).toBeVisible();
    await expect(page.getByTestId('tool-card-nup')).toBeVisible();

    // 所有工具卡片皆已移除「已開放使用」膠囊標籤
    await expect(page.locator('.stage-badge--ready')).toHaveCount(0);
    await expect(page.getByText('已開放使用')).toHaveCount(0);

    // 驗證「進階功能」卡片區最右側緊接於 OCR 之後的 Ykkm's Blog 與 GitHub 連結卡片
    const advCards = page.locator('section[aria-labelledby="cat-advanced"] .tool-card');
    const advTestIds = await advCards.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-testid')),
    );
    expect(advTestIds.slice(-3)).toEqual([
      'tool-card-ocr',
      'tool-card-ykkm-blog',
      'tool-card-github',
    ]);

    const blogCard = page.getByTestId('tool-card-ykkm-blog');
    await expect(blogCard).toBeVisible();
    await expect(blogCard).toHaveAttribute('href', 'https://vellumchor.com/');
    await expect(blogCard).toHaveAttribute('target', '_blank');
    await expect(blogCard).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(blogCard).toContainText("Ykkm's Blog");
    await expect(blogCard).toContainText('前往閱讀 ↗');
    await expect(blogCard.locator('svg.blog-y-icon')).toBeVisible();
    await expect(blogCard.locator('img')).toHaveCount(0);

    const ghCard = page.getByTestId('tool-card-github');
    await expect(ghCard).toBeVisible();
    await expect(ghCard).toHaveAttribute('target', '_blank');
    await expect(ghCard).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(ghCard).toContainText('GitHub');
    await expect(ghCard.locator('img')).toHaveCount(0);

    await audit.assertClean();
  });

  test('證件影本：預設扁平化防拆（無可抽取浮水印文字層＋清除中繼資料）與向量中文浮水印驗證', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/id-copy');
    await page.getByTestId('id-front-input').setInputFiles(fixtures.idFrontImg);
    await page.getByTestId('id-back-input').setInputFiles(fixtures.idBackImg);
    await expect(page.getByTestId('id-run-btn')).toBeEnabled();

    await page.getByTestId('id-wm-preset-租屋簽約').click();
    await expect(page.getByTestId('id-wm-input')).toHaveValue('僅供租屋簽約使用');
    await page.getByTestId('id-wm-date-enable').check();
    await expect(page.getByTestId('id-flatten-check')).toBeChecked();

    // 測試「自訂」倍率切換與滑桿即時更新（0.5x–1.8x）
    await expect(page.getByTestId('id-scale-custom-row')).toBeHidden();
    await page.getByTestId('id-scale-custom').click();
    await expect(page.getByTestId('id-scale-custom-row')).toBeVisible();
    await page.getByTestId('id-scale-slider').fill('1.65');
    await page.getByTestId('id-scale-slider').dispatchEvent('input');
    await expect(page.getByTestId('id-scale-value')).toHaveText('1.65×');

    // 1. 預設扁平化輸出
    await page.getByTestId('id-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [dlFlat] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const flatBytes = new Uint8Array(fs.readFileSync((await dlFlat.path())!));
    const flatInfo = await inspectPdf(flatBytes);
    expect(flatInfo.numPages).toBe(1);
    expect(flatInfo.pages[0].width).toBeCloseTo(595.28, 0);
    expect(flatInfo.pages[0].height).toBeCloseTo(841.89, 0);
    expect(flatInfo.pages[0].text).toBe('');
    const flatDoc = await PDFDocument.load(flatBytes, { updateMetadata: false });
    expect(flatDoc.getTitle() ?? '').toBe('');
    expect(flatDoc.getProducer() ?? '').toBe('');

    // 2. 取消扁平化以驗證繁中思源黑體浮水印無缺字
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('id-flatten-check').uncheck();
    await page.getByTestId('id-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [dlVec] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const vecBytes = new Uint8Array(fs.readFileSync((await dlVec.path())!));
    const vecInfo = await inspectPdf(vecBytes);
    expect(vecInfo.numPages).toBe(1);
    expect(vecInfo.pages[0].text).toContain('僅供租屋簽約使用');
    expect(vecInfo.pages[0].text).toContain('民國');

    await audit.assertClean();
  });

  test('送件包整理：PDF＋圖片混放排序旋轉刪除、插入民國年檔名與整合指定大小壓縮', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/packet');
    await page
      .getByTestId('file-input')
      .setInputFiles([fixtures.multipage, fixtures.idFrontImg, fixtures.exifRotatedJpg]);

    await expect(page.getByTestId('packet-summary')).toContainText('共 5 頁（PDF 3 頁 · 圖片 2 張）', {
      timeout: 20000,
    });

    // 旋轉第 1 頁、後移第 1 頁、刪除最後 1 頁
    await page.getByTestId('packet-rot-0').click();
    await page.getByTestId('packet-right-0').click();
    await page.getByTestId('packet-del-4').click();
    await expect(page.getByTestId('packet-summary')).toContainText('共 4 頁（PDF 3 頁 · 圖片 1 張）');

    await page.getByTestId('packet-insert-roc-date').click();
    await expect(page.getByTestId('packet-filename-input')).toHaveValue(/送件資料包_\d{6,7}/);

    await page.getByTestId('packet-compress-check').check();

    // 驗證極端無效目標大小（-1 / 0 MB）會被白話錯誤訊息攔截，不執行壓縮也不顯示負數 Bytes
    await page.getByTestId('packet-target-mb').fill('-1');
    await page.getByTestId('packet-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('目標大小格式不正確');

    await page.getByTestId('packet-target-mb').fill('0');
    await page.getByTestId('packet-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('目標大小格式不正確');

    await page.getByTestId('packet-preset-2mb').click();
    await page.getByTestId('packet-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 30000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const info = await inspectPdf(outBytes);
    expect(info.numPages).toBe(4);
    for (const p of info.pages) {
      expect(p.width).toBeCloseTo(595.28, 0);
      expect(p.height).toBeCloseTo(841.89, 0);
    }
    const allText = info.pages.map((p) => p.text).join('|');
    expect(allText).toContain('MULTIPAGE-PAGE-1');
    expect(allText).toContain('MULTIPAGE-PAGE-2');
    expect(allText).toContain('MULTIPAGE-PAGE-3');

    // 點擊「繼續處理其他檔案」應清空舊清單與目標大小狀態
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await expect(page.getByTestId('packet-summary')).toBeHidden();
    await expect(page.getByTestId('packet-compress-check')).not.toBeChecked();

    await audit.assertClean();
  });

  test('省紙排版：5 頁直橫混排做 2 合 1（3 張）與 4 合 1（2 張）驗證', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/nup');
    await page.getByTestId('file-input').setInputFiles(fixtures.mixed5Pages);
    await expect(page.getByTestId('nup-preview-meta')).toContainText('5 頁將排成 3 張', {
      timeout: 20000,
    });

    // 2 合 1 -> 3 張
    await page.getByTestId('nup-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [dl2] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const bytes2 = new Uint8Array(fs.readFileSync((await dl2.path())!));
    const info2 = await inspectPdf(bytes2);
    expect(info2.numPages).toBe(3);
    expect(info2.pages[0].width).toBeGreaterThan(info2.pages[0].height);

    // 切為 4 合 1 -> 2 張
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('nup-per-4').click();
    await expect(page.getByTestId('nup-preview-meta')).toContainText('5 頁將排成 2 張');
    await page.getByTestId('nup-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [dl4] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const bytes4 = new Uint8Array(fs.readFileSync((await dl4.path())!));
    const info4 = await inspectPdf(bytes4);
    expect(info4.numPages).toBe(2);
    expect(info4.pages[0].height).toBeGreaterThan(info4.pages[0].width);

    await audit.assertClean();
  });

  test('斷網離線驗證：快取後斷網重整，3 項階段 5B 工具皆可正常執行', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/');
    const offlineBtn = page.getByTestId('offline-btn');
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    await context.setOffline(true);
    try {
      // 1. 證件影本離線重整執行
      await page.goto('/#/id-copy');
      await page.reload();
      await page.getByTestId('id-front-input').setInputFiles(fixtures.idFrontImg);
      await page.getByTestId('id-run-btn').click();
      await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

      // 2. 送件包整理離線重整執行
      await page.goto('/#/packet');
      await page.reload();
      await page.getByTestId('file-input').setInputFiles([fixtures.multipage, fixtures.idFrontImg]);
      await expect(page.getByTestId('packet-summary')).toContainText('共 4 頁', { timeout: 20000 });
      await page.getByTestId('packet-run-btn').click();
      await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

      // 3. 省紙排版離線重整執行
      await page.goto('/#/nup');
      await page.reload();
      await page.getByTestId('file-input').setInputFiles(fixtures.mixed5Pages);
      await expect(page.getByTestId('nup-preview-meta')).toContainText('5 頁將排成 3 張', {
        timeout: 20000,
      });
      await page.getByTestId('nup-run-btn').click();
      await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    } finally {
      await context.setOffline(false);
    }

    await audit.assertClean();
  });
});
