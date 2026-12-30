import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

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
      const textContent = await page.getTextContent();
      const text = textContent.items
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

test.describe('紙墨 PDF — 階段 0 端到端驗證', () => {
  test('完整合併流程、CSP 標頭、零外部連線與零上傳監看', async ({ page, context, baseURL }) => {
    const allowedOrigin = new URL(baseURL!).origin;
    const allRequests: Array<{ url: string; method: string; postData: string | null }> = [];
    const failedResponses: Array<{ url: string; status: number }> = [];
    const cspViolations: string[] = [];
    const pageErrors: string[] = [];

    // 監看整個 BrowserContext（包含 Page、Web Worker、Service Worker）的所有網路請求
    context.on('request', (req) => {
      allRequests.push({
        url: req.url(),
        method: req.method(),
        postData: req.postData(),
      });
    });

    context.on('response', (res) => {
      if (res.status() >= 400) {
        failedResponses.push({ url: res.url(), status: res.status() });
      }
    });

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.addInitScript(() => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
      window.addEventListener('securitypolicyviolation', (e) => {
        (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
          `${e.violatedDirective}: ${e.blockedURI}`,
        );
      });
    });

    // 1. 驗證首頁與 HTTP CSP 標頭
    const homeResponse = await page.goto('/');
    expect(homeResponse?.status()).toBe(200);
    expect(homeResponse?.headers()['content-security-policy']).toBe(EXPECTED_CSP);

    // 同時檢查 PDF.js Worker 也帶有相同的 CSP 標頭
    const workerResponse = await page.request.get('/vendor/pdfjs/pdf.worker.min.mjs');
    expect(workerResponse.status()).toBe(200);
    expect(workerResponse.headers()['content-security-policy']).toBe(EXPECTED_CSP);

    // 驗證首頁顯示工具分類與「合併 PDF」卡片
    await expect(page.getByRole('heading', { name: '頁面操作' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '轉換與填寫' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '檔案處理' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '進階功能' })).toBeVisible();

    await page.getByTestId('tool-card-merge').click();
    await expect(page.getByRole('heading', { name: '合併 PDF' })).toBeVisible();

    // 2. 上傳三個測試 PDF（中文檔名、多頁、旋轉頁）
    await page
      .getByTestId('file-input')
      .setInputFiles([fixtures.chineseFilename, fixtures.multipage, fixtures.rotatedPages]);

    await expect(page.getByTestId('queue-item-0')).toContainText('中文檔名測試.pdf');
    await expect(page.getByTestId('queue-item-1')).toContainText('multipage.pdf');
    await expect(page.getByTestId('queue-item-2')).toContainText('rotated-pages.pdf');
    await expect(page.getByTestId('queue-item-2')).toContainText('含旋轉頁');
    await expect(page.getByTestId('merge-summary')).toContainText('共 8 頁');

    // 確認三個縮圖都已透過 PDF.js 成功渲染
    const thumbs = page.locator('.pdf-queue__thumb-img');
    await expect(thumbs).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      const ok = await thumbs.nth(i).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
      expect(ok).toBe(true);
    }

    // 3. 測試排序調整：把第 2 個檔案（multipage.pdf）上移到第一位
    await page.getByTestId('move-up-1').click();
    await expect(page.getByTestId('queue-item-0')).toContainText('multipage.pdf');
    await expect(page.getByTestId('queue-item-1')).toContainText('中文檔名測試.pdf');

    // 4. 自訂中文輸出檔名並執行合併
    await page.locator('#merge-output-name').fill('測試合併成果_繁體中文');
    await page.getByTestId('merge-btn').click();

    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('download-panel')).toContainText('共 8 頁');

    // 5. 觸發實際下載並重新開啟檔案驗證內容與順序
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    expect(download.suggestedFilename()).toBe('測試合併成果_繁體中文.pdf');

    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    const downloadedBytes = new Uint8Array(fs.readFileSync(downloadedPath!));

    const libDoc = await PDFDocument.load(downloadedBytes);
    expect(libDoc.getPageCount()).toBe(8);

    const parsedPages = await inspectPdfBytes(downloadedBytes);
    expect(parsedPages).toHaveLength(8);
    expect(parsedPages[0].text).toContain('MULTIPAGE-PAGE-1');
    expect(parsedPages[1].text).toContain('MULTIPAGE-PAGE-2');
    expect(parsedPages[2].text).toContain('MULTIPAGE-PAGE-3');
    expect(parsedPages[3].text).toContain('中文檔名測試文件');
    expect(parsedPages[4]).toMatchObject({ rotate: 0 });
    expect(parsedPages[5]).toMatchObject({ rotate: 90 });
    expect(parsedPages[6]).toMatchObject({ rotate: 180 });
    expect(parsedPages[7]).toMatchObject({ rotate: 270 });

    // 6. 嚴格檢查網路請求（含 Worker）：零外部網域、零上傳、零 CSP 違規
    const collectedViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    );
    cspViolations.push(...collectedViolations);

    expect(cspViolations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(failedResponses).toEqual([]);

    for (const req of allRequests) {
      const isLocalOrInline =
        req.url.startsWith(allowedOrigin) ||
        req.url.startsWith('blob:') ||
        req.url.startsWith('data:');
      expect(isLocalOrInline, `Unexpected external request: ${req.url}`).toBe(true);
      expect(req.method, `Unexpected non-GET request: ${req.method} ${req.url}`).toBe('GET');
      expect(req.postData, `Unexpected request body to ${req.url}`).toBeNull();
      expect(decodeURIComponent(req.url)).not.toContain('中文檔名測試');
      expect(decodeURIComponent(req.url)).not.toContain('測試合併成果');
    }
  });

  test('非 PDF、損壞檔與加密檔皆顯示清楚白話中文錯誤訊息', async ({ page }) => {
    await page.goto('/#/merge');
    await page
      .getByTestId('file-input')
      .setInputFiles([fixtures.notAPdf, fixtures.corrupted, fixtures.encrypted]);

    const alerts = page.getByTestId('alerts-stack');
    await expect(alerts).toContainText('這不是有效的 PDF 檔案');
    await expect(alerts).toContainText('PDF 檔案已損壞或格式異常');
    await expect(alerts).toContainText('檔案已加密保護');
    await expect(alerts).toContainText('建議做法：');
  });

  test('準備離線使用後，在完全斷網狀態下重新整理仍可執行合併', async ({ page, context }) => {
    await page.goto('/');

    const offlineBtn = page.getByTestId('offline-btn');
    await expect(offlineBtn).toBeVisible();
    await offlineBtn.click();

    // 等待全部離線元件下載完成並顯示「可離線使用」
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    // 模擬完全斷網
    await context.setOffline(true);

    // 斷網下重新載入整頁
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('offline-btn')).toContainText('可離線使用', { timeout: 15000 });

    // 進入合併 PDF 並在完全斷網下完成合併與下載
    await page.getByTestId('tool-card-merge').click();
    await page
      .getByTestId('file-input')
      .setInputFiles([fixtures.chineseText, fixtures.multipage]);

    await expect(page.getByTestId('merge-summary')).toContainText('共 4 頁');
    await page.getByTestId('merge-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const pathOnDisk = await download.path();
    const bytes = new Uint8Array(fs.readFileSync(pathOnDisk!));
    const parsed = await inspectPdfBytes(bytes);
    expect(parsed).toHaveLength(4);
    expect(parsed[0].text).toContain('紙墨PDF測試文件');
    expect(parsed[3].text).toContain('MULTIPAGE-PAGE-3');

    await context.setOffline(false);
  });

  test('隱私與驗證頁面精簡呈現 3 步驟斷網驗證、快取說明與折疊進階檢查', async ({ page }) => {
    await page.goto('/#/privacy');
    await expect(page.getByRole('heading', { name: '隱私與驗證' })).toBeVisible();
    await expect(page.getByText('3 步驟親自斷網驗證')).toBeVisible();
    await expect(page.getByTestId('offline-cache-hint')).toContainText('瀏覽器快取');
    await expect(page.getByTestId('topbar-offline-hint')).toContainText('瀏覽器快取');

    const details = page.getByTestId('advanced-verify-details');
    await expect(details).toBeVisible();
    await details.locator('summary').click();
    await expect(details).toContainText('檢查開發者工具的網路紀錄');
    await expect(details).toContainText('Content-Security-Policy');
  });

  test('精簡導覽列與首頁、按需快取、離線確認連點彩蛋、清除快取與機制說明彈窗', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
      window.addEventListener('securitypolicyviolation', (e) => {
        (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
          `${e.violatedDirective}: ${e.blockedURI}`,
        );
      });
    });

    await page.goto('/');

    // 1. 精簡頁首導覽列（僅保留「全部工具」與「隱私與驗證」）與首頁主視覺（無「立即使用：合併 PDF」）
    const navLinks = page.locator('nav[aria-label="主導覽"] a');
    await expect(navLinks).toHaveText(['全部工具', '隱私與驗證']);
    await expect(page.getByRole('link', { name: '立即使用：合併 PDF' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '查看隱私與斷網驗證步驟' })).toBeVisible();

    // 2. 確認使用者主動點擊下載之前，Cache Storage 維持完全空白（嚴格按需寫入）
    const offlineBtn = page.getByTestId('offline-btn');
    await expect(offlineBtn).toContainText('準備離線使用');
    const cachesBeforeDownload = await page.evaluate(() => caches.keys());
    expect(cachesBeforeDownload).toEqual([]);

    // 3. 下載基礎離線元件
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    // 4. 第 1 次點擊已下載按鈕：靜默核對不閃回下載中，純顯示「已確認」且 data-heat="1"
    await offlineBtn.click();
    await expect(offlineBtn).toHaveText('已確認');
    await expect(offlineBtn).toHaveAttribute('data-heat', '1');

    // 5. 第 2–5 次點擊：顏色逐階加深（data-heat 2..5），文字維持純「已確認」（第 4–5 階含持續微震動）
    for (let stage = 2; stage <= 5; stage += 1) {
      await offlineBtn.click({ force: stage >= 5 });
      await expect(offlineBtn).toHaveText('已確認');
      await expect(offlineBtn).toHaveAttribute('data-heat', String(stage));
    }

    // 6. 第 6 次點擊：觸發爆炸並炸毀隱藏按鈕，無任何提示訊息，且不刪除實際 Cache Storage
    await offlineBtn.click({ force: true });
    await expect(offlineBtn).toBeHidden({ timeout: 5000 });
    await expect(page.locator('.alerts-stack')).toHaveCount(0);

    const cachesAfterBoom = await page.evaluate(() => caches.keys());
    expect(cachesAfterBoom.length).toBeGreaterThan(0);

    // 7. F5 重新整理後按鈕恢復正常已就緒狀態
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('offline-btn')).toBeVisible();
    await expect(page.getByTestId('offline-btn')).toContainText('可離線使用', { timeout: 15000 });

    // 8. 進入隱私與驗證頁：測試「清除離線快取」與「了解離線與儲存機制」<dialog>
    await page.getByRole('link', { name: '隱私與驗證' }).click();
    const clearBtn = page.getByTestId('clear-offline-cache-btn');
    await expect(clearBtn).toBeVisible();
    await clearBtn.click();

    await expect(clearBtn).toBeHidden({ timeout: 10000 });
    await expect(page.getByTestId('offline-btn')).toContainText('準備離線使用');
    await expect(page.getByTestId('privacy-offline-btn')).toContainText('準備離線使用');
    const cachesAfterClear = await page.evaluate(() => caches.keys());
    expect(cachesAfterClear).toEqual([]);

    // 9. 「了解離線與儲存機制」改為與進階驗證一致的 <details> 折疊卡片，可正常展開與收合
    const storageDetails = page.getByTestId('storage-info-details');
    await expect(storageDetails).toBeVisible();
    await expect(storageDetails).not.toHaveAttribute('open', '');
    await page.getByTestId('storage-info-summary').click();
    await expect(storageDetails).toHaveAttribute('open', '');
    await expect(storageDetails).toContainText('檔案位置');
    await expect(storageDetails).toContainText('離線套件為何保留');
    await expect(storageDetails).toContainText('何時清除');
    await page.getByTestId('storage-info-summary').click();
    await expect(storageDetails).not.toHaveAttribute('open', '');

    // 10. 嚴格確認零 CSP 違規（含彩蛋熱度樣式、18 片爆炸碎屑與折疊卡片皆無 inline style）
    const cspViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    );
    expect(cspViolations).toEqual([]);
  });
});
