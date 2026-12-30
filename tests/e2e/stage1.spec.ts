import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;

test.beforeAll(async () => {
  fixtures = await generateTestFixtures();
});

async function inspectPdfBytes(bytes: Uint8Array): Promise<Array<{ text: string; rotate: number }>> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const pdf = await loadingTask.promise;
  try {
    const pages: Array<{ text: string; rotate: number }> = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join('')
        .replace(/\s+/g, '');
      pages.push({
        text,
        rotate: ((page.rotate % 360) + 360) % 360,
      });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

function attachNetworkAndSecurityAudit(page: Page, context: BrowserContext, allowedOrigin: string) {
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
    requests,
    async initCspListener() {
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
      const cspViolations = await page.evaluate(
        () => (window as unknown as { __cspViolations: string[] }).__cspViolations ?? [],
      );
      expect(cspViolations).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedResponses).toEqual([]);

      for (const req of requests) {
        const okOrigin =
          req.url.startsWith(allowedOrigin) ||
          req.url.startsWith('blob:') ||
          req.url.startsWith('data:');
        expect(okOrigin, `Unexpected external request: ${req.url}`).toBe(true);
        expect(req.method, `Unexpected method: ${req.method} ${req.url}`).toBe('GET');
        expect(req.postData, `Unexpected upload body to ${req.url}`).toBeNull();
      }
    },
  };
}

test.describe('紙墨 PDF — 階段 1 頁面操作完整端到端測試', () => {
  test('按需載入：首頁啟動不預先下載思源黑體與 PDF 運算 Worker', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/');
    await expect(page.getByTestId('tool-card-split')).toBeVisible();
    await expect(page.getByTestId('tool-card-watermark')).toBeVisible();

    const urls = audit.requests.map((r) => r.url);
    expect(urls.some((u) => u.includes('NotoSansTC-Regular.otf'))).toBe(false);
    expect(urls.some((u) => u.includes('pdf-ops.worker'))).toBe(false);

    await audit.assertClean();
  });

  test('拆分 PDF：依頁碼範圍拆成多檔並下載有效 ZIP', async ({ page, context, baseURL }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/split');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('split-summary')).toContainText('共 3 頁');
    await expect(page.getByTestId('page-thumbnail-grid')).toBeVisible();

    await page.getByTestId('split-range-input').fill('1-2, 3');
    await page.getByTestId('split-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('download-panel')).toContainText('內含 2 份 PDF');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.zip$/);

    const zipBytes = new Uint8Array(fs.readFileSync((await download.path())!));
    const entries = unzipSync(zipBytes);
    const names = Object.keys(entries);
    expect(names).toHaveLength(2);
    const p1 = await inspectPdfBytes(entries[names[0]]);
    const p2 = await inspectPdfBytes(entries[names[1]]);
    expect(p1).toHaveLength(2);
    expect(p2).toHaveLength(1);
    expect(p2[0].text).toContain('MULTIPAGE-PAGE-3');

    await audit.assertClean();
  });

  test('整理頁面：插入其他 PDF、刪除頁面與重新排序', async ({ page, context, baseURL }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/organize');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('organize-summary')).toContainText('目前保留 3 頁');

    // 插入中文 PDF（總共變 4 頁）
    await page.getByTestId('organize-insert-input').setInputFiles(fixtures.chineseText);
    await expect(page.getByTestId('organize-summary')).toContainText('目前保留 4 頁');

    // 刪除第 2 頁（MULTIPAGE-PAGE-2）→ 剩 3 頁（P1, P3, 中文）
    await page.getByTestId('org-del-1').click();
    await expect(page.getByTestId('organize-summary')).toContainText('目前保留 3 頁');

    // 把第 1 頁右移一格 → 順序變為 P3, P1, 中文
    await page.getByTestId('org-right-0').click();
    await page.getByTestId('organize-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await download.path())!));
    const pages = await inspectPdfBytes(outBytes);
    expect(pages).toHaveLength(3);
    expect(pages[0].text).toContain('MULTIPAGE-PAGE-3');
    expect(pages[1].text).toContain('MULTIPAGE-PAGE-1');
    expect(pages[2].text).toContain('紙墨PDF測試文件');

    await audit.assertClean();
  });

  test('旋轉頁面：單頁與全部旋轉皆正確套用至輸出檔', async ({ page, context, baseURL }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/rotate');
    await page.getByTestId('file-input').setInputFiles(fixtures.rotatedPages);
    await expect(page.getByTestId('rotate-summary')).toContainText('共 4 頁');

    // 原角度 0, 90, 180, 270 → 全部右轉 90° 後應為 90, 180, 270, 0；再把第 1 頁右轉 90° → 180
    await page.getByTestId('rotate-all-right').click();
    await page.getByTestId('rotate-right-0').click();
    await page.getByTestId('rotate-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await download.path())!));
    const doc = await PDFDocument.load(outBytes);
    expect(doc.getPage(0).getRotation().angle).toBe(180);
    expect(doc.getPage(1).getRotation().angle).toBe(180);
    expect(doc.getPage(2).getRotation().angle).toBe(270);
    expect(doc.getPage(3).getRotation().angle).toBe(0);

    await audit.assertClean();
  });

  test('裁剪頁面：明確顯示隱藏提醒且正確縮減 CropBox', async ({ page, context, baseURL }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/crop');
    await expect(page.getByTestId('crop-privacy-warning')).toContainText('只是隱藏，內容仍在檔案裡');

    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('crop-summary')).toContainText('共 3 頁');

    await page.getByTestId('crop-top').fill('15');
    await page.getByTestId('crop-bottom').fill('15');
    await page.getByTestId('crop-left').fill('10');
    await page.getByTestId('crop-right').fill('10');
    await page.getByTestId('crop-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await download.path())!));
    const doc = await PDFDocument.load(outBytes);
    const cropBox = doc.getPage(0).getCropBox();
    expect(cropBox.width).toBeCloseTo(595 * 0.8, 0);
    expect(cropBox.height).toBeCloseTo(842 * 0.7, 0);

    await audit.assertClean();
  });

  test('加上頁碼：繁體中文格式按需載入思源黑體並正確寫入', async ({ page, context, baseURL }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/page-numbers');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('pagenum-summary')).toContainText('共 3 頁');

    await page.getByTestId('pagenum-start').fill('3');
    await page.getByTestId('pagenum-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await download.path())!));
    const pages = await inspectPdfBytes(outBytes);
    expect(pages[0].text).toContain('第3/5頁');
    expect(pages[2].text).toContain('第5/5頁');

    await audit.assertClean();
  });

  test('加上浮水印：支援繁體中文文字浮水印與圖片浮水印', async ({ page, context, baseURL }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/watermark');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('watermark-summary')).toContainText('共 3 頁');

    // 1. 文字浮水印
    await page.getByTestId('wm-text-input').fill('內部審閱專用');
    await page.getByTestId('wm-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [textDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const textOut = new Uint8Array(fs.readFileSync((await textDl.path())!));
    const textPages = await inspectPdfBytes(textOut);
    expect(textPages[0].text).toContain('內部審閱專用');

    // 2. 切換圖片浮水印
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('wm-kind-image').click();
    await page.getByTestId('wm-image-input').setInputFiles(fixtures.watermarkLogo);
    await page.getByTestId('wm-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [imgDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const imgOut = new Uint8Array(fs.readFileSync((await imgDl.path())!));
    const imgDoc = await PDFDocument.load(imgOut);
    expect(imgDoc.getPageCount()).toBe(3);

    await audit.assertClean();
  });

  test('斷網狀態下仍可執行階段 1 工具（含按需載入繁中思源黑體與 ZIP 拆分）', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    const offlineBtn = page.getByTestId('offline-btn');
    await expect(offlineBtn).toContainText('MB', { timeout: 10000 });
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 15000 });

    // 離線執行中文頁碼（會從快取讀取 NotoSansTC-Regular.otf 與 pdf-ops.worker）
    await page.getByTestId('tool-card-page-numbers').click();
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('pagenum-summary')).toContainText('共 3 頁');
    await page.getByTestId('pagenum-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const pages = await inspectPdfBytes(outBytes);
    expect(pages[0].text).toContain('第1/3頁');

    // 繼續在斷網狀態下透過首頁工具卡片測試拆分 PDF 並打包為 ZIP
    await page.getByRole('link', { name: '全部工具' }).click();
    await page.getByTestId('tool-card-split').click();
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('split-summary')).toContainText('共 3 頁');
    await page.getByTestId('split-range-input').fill('1-2, 3');
    await page.getByTestId('split-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [zipDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const zipBytes = new Uint8Array(fs.readFileSync((await zipDl.path())!));
    expect(Object.keys(unzipSync(zipBytes))).toHaveLength(2);

    await context.setOffline(false);
  });

  test('/ 與 /#/privacy 離線 reload 零錯誤與零網路失敗（Network 零紅字）', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    const offlineBtn = page.getByTestId('offline-btn');
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    const offlineFailures: string[] = [];
    const offlineBadStatuses: Array<{ url: string; status: number }> = [];
    const offlinePageErrors: string[] = [];

    await context.setOffline(true);

    context.on('requestfailed', (req) => {
      offlineFailures.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
    });
    context.on('response', (res) => {
      if (res.status() >= 400) {
        offlineBadStatuses.push({ url: res.url(), status: res.status() });
      }
    });
    page.on('pageerror', (err) => offlinePageErrors.push(err.message));

    // 1. 在 / 離線重整
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: '把 PDF 處理留在本地完成!' })).toBeVisible();
    await expect(offlineBtn).toContainText('可離線使用');

    // 2. 切到 /#/privacy 後模擬使用者按 F5 離線重整
    await page.getByRole('link', { name: '隱私與驗證' }).click();
    await expect(page.getByRole('heading', { name: '隱私與驗證' })).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: '隱私與驗證' })).toBeVisible();
    await expect(offlineBtn).toContainText('可離線使用');

    expect(offlineFailures).toEqual([]);
    expect(offlineBadStatuses).toEqual([]);
    expect(offlinePageErrors).toEqual([]);

    await context.setOffline(false);
  });

  test('同一份多頁 PDF 線上與離線處理的輸出大小與頁數一致', async ({ page, context }) => {
    // 先線上處理 multipage.pdf（全部右轉 90°）
    await page.goto('/#/rotate');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('rotate-summary')).toContainText('共 3 頁');
    await page.getByTestId('rotate-all-right').click();
    await page.getByTestId('rotate-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [onlineDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const onlineBytes = new Uint8Array(fs.readFileSync((await onlineDl.path())!));
    const onlineDoc = await PDFDocument.load(onlineBytes);
    const onlinePageCount = onlineDoc.getPageCount();

    // 完成離線準備後斷網重整，處理同一份檔案
    const offlineBtn = page.getByTestId('offline-btn');
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '旋轉頁面' })).toBeVisible();

    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('rotate-summary')).toContainText('共 3 頁');
    await page.getByTestId('rotate-all-right').click();
    await page.getByTestId('rotate-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [offlineDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const offlineBytes = new Uint8Array(fs.readFileSync((await offlineDl.path())!));
    const offlineDoc = await PDFDocument.load(offlineBytes);

    expect(offlineDoc.getPageCount()).toBe(onlinePageCount);
    expect(offlineBytes.byteLength).toBe(onlineBytes.byteLength);

    await context.setOffline(false);
  });

  test('偵測到舊版快取版本時提示「有新版離線元件待更新」，點選後更新完成', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('zhimo-pdf-offline-version', 'zhimo-pdf-stale000000');
    });

    await page.goto('/');
    const banner = page.getByTestId('offline-update-banner');
    await expect(banner).toBeVisible({ timeout: 10000 });
    await expect(banner).toContainText('有新版離線元件待更新');

    await page.getByTestId('offline-update-btn').click();
    await expect(page.getByTestId('offline-btn')).toContainText('可離線使用', { timeout: 30000 });
    await expect(banner).toBeHidden();
  });

  test('超過 50 頁自動切為輕量模式、支援單頁預覽、旋轉不重繪畫布且按需載入縮圖', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/rotate');
    await page.getByTestId('file-input').setInputFiles(fixtures.large55Pages);
    await expect(page.getByTestId('rotate-summary')).toContainText('共 55 頁');

    // 1. 超過 50 頁自動切為輕量模式，初始 0 張縮圖被渲染
    const grid = page.getByTestId('page-thumbnail-grid');
    await expect(grid).toHaveAttribute('data-mode', 'lightweight');
    await expect(grid.locator('img.thumb-card__img')).toHaveCount(0);

    // 2. 單頁「預覽此頁」僅渲染該頁
    await page.getByTestId('preview-page-0').click();
    const firstImg = page.getByTestId('page-thumb-0').locator('img.thumb-card__img');
    await expect(firstImg).toBeVisible({ timeout: 10000 });
    await expect(grid.locator('img.thumb-card__img')).toHaveCount(1);

    // 3. 驗證旋轉操作原地修改 CSS transform class，完全不重建 <img> 或重繪畫布
    await firstImg.evaluate((el) => {
      (el as unknown as { __sameNodeMarker?: boolean }).__sameNodeMarker = true;
    });
    await page.getByTestId('rotate-right-0').click();
    await expect(firstImg).toHaveClass(/thumb-img--rot90/);
    const stillSameNode = await firstImg.evaluate(
      (el) => (el as unknown as { __sameNodeMarker?: boolean }).__sameNodeMarker === true,
    );
    expect(stillSameNode).toBe(true);

    // 4. 開啟縮圖模式後採 IntersectionObserver 可視區域按需載入（不會一次繪製全部 55 頁）
    await page.getByTestId('toggle-thumbs-btn').click();
    await expect(grid).toHaveAttribute('data-mode', 'thumbnails');
    await expect
      .poll(async () => grid.locator('img.thumb-card__img').count(), { timeout: 10000 })
      .toBeGreaterThan(2);
    const renderedCount = await grid.locator('img.thumb-card__img').count();
    expect(renderedCount).toBeLessThan(40);

    await audit.assertClean();
  });

  test('加上頁碼防呆：起始編號為 0／負數或起始套用頁數超過總頁數皆顯示白話錯誤攔截', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachNetworkAndSecurityAudit(page, context, new URL(baseURL!).origin);
    await audit.initCspListener();

    await page.goto('/#/page-numbers');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('pagenum-summary')).toContainText('共 3 頁');

    await page.getByTestId('pagenum-start').fill('0');
    await page.getByTestId('pagenum-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('起始編號格式不正確');

    await page.getByTestId('pagenum-start').fill('-1');
    await page.getByTestId('pagenum-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('起始編號格式不正確');

    await page.getByTestId('pagenum-start').fill('1');
    await page.getByTestId('pagenum-from').fill('99');
    await page.getByTestId('pagenum-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('起始套用頁數超出總頁數');

    await audit.assertClean();
  });
});
