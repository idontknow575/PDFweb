import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;

test.beforeAll(async () => {
  fixtures = await generateTestFixtures();
});

async function extractTextWithPdfjs(bytes: Uint8Array): Promise<string[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      pages.push(
        tc.items
          .map((it) => ('str' in it ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim(),
      );
    }
    return pages;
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

test.describe('紙墨 PDF — 階段 4B OCR 文字辨識與分組離線端到端測試', () => {
  test('按需載入：首頁啟動不會預先載入 OCR 引擎或 tessdata 語言包', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/');
    await expect(page.getByTestId('tool-card-ocr')).toBeVisible();
    await expect(page.getByTestId('offline-ocr-btn')).toBeVisible();

    const urls = audit.requests.map((r) => r.url);
    expect(urls.some((u) => u.includes('/vendor/ocr/'))).toBe(false);
    expect(urls.some((u) => u.includes('traineddata'))).toBe(false);

    await audit.assertClean();
  });

  test('OCR 文字辨識（雙層可搜尋 PDF + 純文字複製與 .txt 下載，零外部連線與零 CSP 違規）', async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(90000);
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    // 確認測試輸入檔原本完全沒有可抽取文字
    const rawScanBytes = new Uint8Array(fs.readFileSync(fixtures.ocrScanSample));
    expect((await extractTextWithPdfjs(rawScanBytes))[0]).toBe('');

    await page.goto('/#/ocr');
    await page.getByTestId('file-input').setInputFiles(fixtures.ocrScanSample);
    await expect(page.getByTestId('ocr-summary')).toContainText('共 1 頁', { timeout: 20000 });

    // 測試「繁體中文＋英文（預設）」執行辨識（同時驗證 chi_tra.traineddata.gz 與 eng.traineddata.gz 自託管載入）
    await page.getByTestId('ocr-lang').selectOption('chi_tra+eng');
    await page.getByTestId('ocr-run-btn').click();

    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 60000 });
    await expect(page.getByTestId('ocr-text-panel')).toBeVisible();

    const plainText = (await page.getByTestId('ocr-plain-text').inputValue()).toUpperCase();
    expect(plainText).toMatch(/ZHIMO|PDF|OCR|2026/);

    // 驗證下載雙層可搜尋 PDF 且可由 pdfjs-dist 抽出辨識文字
    const [pdfDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outPdfBytes = new Uint8Array(fs.readFileSync((await pdfDl.path())!));
    const extracted = (await extractTextWithPdfjs(outPdfBytes))[0].toUpperCase();
    expect(extracted).toMatch(/ZHIMO|PDF|OCR|2026/);

    // 驗證純文字 .txt 下載與複製按鈕
    const [txtDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('ocr-download-txt').click(),
    ]);
    expect(txtDl.suggestedFilename()).toMatch(/\.txt$/);
    const downloadedTxt = fs.readFileSync((await txtDl.path())!, 'utf8').toUpperCase();
    expect(downloadedTxt).toMatch(/ZHIMO|PDF|OCR|2026/);

    await page.getByTestId('ocr-copy-txt').click();

    // 確認所有 OCR 資產皆來自本站 /vendor/ocr/，零外部網域
    const ocrUrls = audit.requests.map((r) => r.url).filter((u) => u.includes('/vendor/ocr/'));
    expect(ocrUrls.some((u) => u.includes('worker.min.js'))).toBe(true);
    expect(ocrUrls.some((u) => u.includes('chi_tra.traineddata.gz'))).toBe(true);
    expect(ocrUrls.some((u) => u.includes('eng.traineddata.gz'))).toBe(true);

    await audit.assertClean();
  });

  test('分組離線快取：基礎離線不含 OCR 語言包；加裝 OCR 語言包後斷網重整仍可完成 OCR 辨識', async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(120000);
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/');

    // 1. 先點「準備離線使用」（僅下載基礎離線元件）
    await page.getByTestId('offline-btn').click();
    await expect(page.getByTestId('offline-btn')).toContainText('可離線使用', { timeout: 60000 });
    // 確認基礎離線不會自動下載 OCR 語言包
    await expect(page.getByTestId('offline-ocr-btn')).toContainText('+ OCR 語言包');

    // 2. 點選「+ OCR 語言包」額外下載 OCR 離線元件
    await page.getByTestId('offline-ocr-btn').click();
    await expect(page.getByTestId('offline-ocr-btn')).toContainText('OCR 已離線', {
      timeout: 60000,
    });

    // 3. 切換為完全斷網狀態，重新整理並執行 OCR 辨識（僅英文較快）
    await context.setOffline(true);
    await page.goto('/#/ocr');
    await page.reload();

    await page.getByTestId('file-input').setInputFiles(fixtures.ocrScanSample);
    await expect(page.getByTestId('ocr-summary')).toContainText('共 1 頁', { timeout: 20000 });
    await page.getByTestId('ocr-lang').selectOption('eng');
    await page.getByTestId('ocr-run-btn').click();

    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 60000 });
    const offlineText = (await page.getByTestId('ocr-plain-text').inputValue()).toUpperCase();
    expect(offlineText).toMatch(/ZHIMO|PDF|OCR|2026/);

    await context.setOffline(false);
    await audit.assertClean();
  });
});
