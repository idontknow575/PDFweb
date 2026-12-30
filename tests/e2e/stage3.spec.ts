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

async function extractPdfText(bytes: Uint8Array, password?: string): Promise<string[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    password,
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const pdf = await loadingTask.promise;
  try {
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      out.push(
        tc.items
          .map((item) => ('str' in item ? item.str : ''))
          .join('')
          .replace(/\s+/g, ''),
      );
    }
    return out;
  } finally {
    await loadingTask.destroy();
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
    requests,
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

test.describe('紙墨 PDF — 階段 3 檔案處理（QPDF WASM）端到端測試', () => {
  test('按需載入：首頁與階段 0–2 不會預先載入 qpdf.wasm 或 qpdf.worker', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/');
    await expect(page.getByTestId('tool-card-protect')).toBeVisible();
    await expect(page.getByTestId('tool-card-compress')).toBeVisible();

    const urls = audit.requests.map((r) => r.url);
    expect(urls.some((u) => u.includes('qpdf.wasm'))).toBe(false);
    expect(urls.some((u) => u.includes('qpdf.worker'))).toBe(false);

    await audit.assertClean();
  });

  test('加密 PDF（AES-256）與解鎖 PDF（錯密碼提示、正確密碼還原、未加密提示）', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    // 1. 以 AES-256 加密 chinese-text.pdf
    await page.goto('/#/protect');
    await expect(page.getByTestId('protect-notice')).toContainText('密碼僅在本機加密');
    await page.getByTestId('file-input').setInputFiles(fixtures.chineseText);
    await page.getByTestId('protect-password').fill('Taiwan#2026');
    await page.getByTestId('protect-confirm').fill('Taiwan#2026');
    await page.getByTestId('protect-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [encDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const encPath = (await encDl.path())!;
    const encBytes = new Uint8Array(fs.readFileSync(encPath));

    // 驗證確實需要密碼才能開啟
    await expect(PDFDocument.load(encBytes, { ignoreEncryption: false })).rejects.toThrow();
    const textsWithPwd = await extractPdfText(encBytes, 'Taiwan#2026');
    expect(textsWithPwd[0]).toContain('紙墨PDF測試文件');

    // 2. 前往「解除密碼」：先測試未加密檔提示
    await page.goto('/#/unlock');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await page.getByTestId('unlock-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('此 PDF 並未加密');

    // 3. 匯入剛剛加密的檔案，先輸錯密碼確認白話錯誤訊息
    await page.getByTestId('file-input').setInputFiles(encPath);
    await page.getByTestId('unlock-password').fill('WrongPassword');
    await page.getByTestId('unlock-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('密碼不正確');

    // 4. 輸入正確密碼解鎖，確認還原為無密碼 PDF
    await page.getByTestId('unlock-password').fill('Taiwan#2026');
    await page.getByTestId('unlock-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [decDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const decBytes = new Uint8Array(fs.readFileSync((await decDl.path())!));
    const unlockedDoc = await PDFDocument.load(decBytes, { ignoreEncryption: false });
    expect(unlockedDoc.isEncrypted).toBe(false);
    const unlockedTexts = await extractPdfText(decBytes);
    expect(unlockedTexts[0]).toContain('紙墨PDF測試文件');

    await audit.assertClean();
  });

  test('修復 PDF：能修好輕微損毀 xref 檔，並對嚴重損毀檔誠實報錯', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/repair');

    // 1. 嚴重損毀檔 → 誠實報錯，不出現下載面板
    await page.getByTestId('file-input').setInputFiles(fixtures.unrepairable);
    await page.getByTestId('repair-run-btn').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('此檔案損毀過重無法修復');
    await expect(page.getByTestId('download-panel')).toBeHidden();

    // 2. 輕微損毀 xref 檔 → 成功修復並可重新開啟讀取中文內容
    await page.getByTestId('file-input').setInputFiles(fixtures.repairableXref);
    await page.getByTestId('repair-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const fixedBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const texts = await extractPdfText(fixedBytes);
    expect(texts[0]).toContain('可修復測試文件');

    await audit.assertClean();
  });

  test('壓縮 PDF：強力模式大幅縮減大圖並保留可選取文字；無法再壓縮時誠實保留原檔', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/compress');
    const origSize = fs.statSync(fixtures.largeImagePdf).size;

    // 1. 大圖測試 PDF + 強力壓縮（預設不勾選整頁轉圖）
    await page.getByTestId('file-input').setInputFiles(fixtures.largeImagePdf);
    await expect(page.getByTestId('compress-raster-checkbox')).not.toBeChecked();
    await page.getByTestId('compress-level-strong').click();
    await page.getByTestId('compress-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('compress-stats')).toContainText('減少');

    const [strongDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const strongPath = (await strongDl.path())!;
    const strongBytes = new Uint8Array(fs.readFileSync(strongPath));

    // 大幅縮小且文字仍維持可選取
    expect(strongBytes.byteLength).toBeLessThan(origSize * 0.5);
    const texts = await extractPdfText(strongBytes);
    expect(texts[0]).toContain('高解析圖片壓縮測試文件：文字必須維持可選取');

    // 2. 將已高度壓縮的輸出檔再次用「普通」模式壓縮 → 誠實提示未變小並保留原檔
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('file-input').setInputFiles(strongPath);
    await page.getByTestId('compress-level-normal').click();
    await page.getByTestId('compress-run-btn').click();
    await expect(page.getByTestId('compress-no-reduction-notice')).toBeVisible({ timeout: 25000 });
    await expect(page.getByTestId('compress-no-reduction-notice')).toContainText('已保留原檔');

    const [keepDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const keepBytes = new Uint8Array(fs.readFileSync((await keepDl.path())!));
    expect(keepBytes.byteLength).toBe(strongBytes.byteLength);

    await audit.assertClean();
  });

  test('階段 3 斷網重整與離線執行：更新快取後斷網仍可完成 AES-256 加密', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    const offlineBtn = page.getByTestId('offline-btn');
    await expect(offlineBtn).toContainText('MB', { timeout: 10000 });
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    await context.setOffline(true);

    await page.getByTestId('tool-card-protect').click();
    await expect(page.getByRole('heading', { name: '加密保護' })).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '加密保護' })).toBeVisible();

    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await page.getByTestId('protect-password').fill('OfflinePwd99');
    await page.getByTestId('protect-confirm').fill('OfflinePwd99');
    await page.getByTestId('protect-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const encBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    await expect(PDFDocument.load(encBytes, { ignoreEncryption: false })).rejects.toThrow();
    const texts = await extractPdfText(encBytes, 'OfflinePwd99');
    expect(texts[0]).toContain('MULTIPAGE-PAGE-1');

    await context.setOffline(false);
  });
});
