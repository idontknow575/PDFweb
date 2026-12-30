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

async function extractPdfText(bytes: Uint8Array): Promise<string[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await loadingTask.promise;
  try {
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      out.push(
        tc.items
          .map((it) => ('str' in it ? it.str : ''))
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

test.describe('紙墨 PDF — 階段 5A 既有工具進階升級端到端測試', () => {
  test('壓縮檔案：指定目標大小二分逼近（保留可選取文字）、已小於目標與無法達標誠實提示', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/compress');
    await page.getByTestId('file-input').setInputFiles(fixtures.largeImagePdf);
    await expect(page.getByTestId('compress-summary')).toContainText('large-image.pdf');

    await page.getByTestId('compress-level-target').click();
    await expect(page.getByTestId('compress-target-box')).toBeVisible();

    // 1. 測試 5 MB 快捷鈕：原檔 (~2 MB) 本就小於 5 MB -> 直接告知不需壓縮
    await page.getByTestId('compress-preset-5').click();
    await page.getByTestId('compress-run-btn').click();
    await expect(page.getByTestId('compress-already-under-notice')).toBeVisible({ timeout: 25000 });
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();

    // 2. 測試自訂目標 0.25 MB：二分逼近達標且維持文字可選取
    await page.getByTestId('compress-target-mb').fill('0.25');
    await page.getByTestId('compress-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 30000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    expect(outBytes.byteLength).toBeLessThanOrEqual(0.25 * 1024 * 1024);
    const texts = await extractPdfText(outBytes);
    expect(texts[0]).toContain('高解析圖片壓縮測試文件');

    // 3. 測試無法達成的極小目標（0.02 MB）：誠實顯示未達標提示與可選整頁轉圖建議
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('compress-target-mb').fill('0.02');
    await page.getByTestId('compress-run-btn').click();
    await expect(page.getByTestId('compress-target-unreached-notice')).toBeVisible({
      timeout: 30000,
    });

    await audit.assertClean();
  });

  test('標記密文：自動偵測台灣身分證（過濾無效檢查碼）與手機號碼、一鍵套用後徹底無法抽取；純掃描檔正確提示', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/redact');
    await page.getByTestId('file-input').setInputFiles(fixtures.taiwanPiiSample);
    await expect(page.getByTestId('redact-summary')).toContainText('共 1 頁', { timeout: 20000 });

    await page.getByTestId('redact-scan-pii-btn').click();
    await expect(page.getByTestId('redact-pii-panel')).toBeVisible({ timeout: 20000 });
    const piiItems = page.getByTestId('redact-pii-list').locator('li');
    await expect(piiItems).toHaveCount(4);
    await expect(page.getByTestId('redact-pii-list')).toContainText('A12****789');
    await expect(page.getByTestId('redact-pii-list')).toContainText('F12****784');
    await expect(page.getByTestId('redact-pii-list')).toContainText('0912-***-678');
    await expect(page.getByTestId('redact-pii-list')).toContainText('0987-***-321');
    // 確認無效檢查碼 A123456780 不在清單中
    await expect(page.getByTestId('redact-pii-list')).not.toContainText('780');

    // 一鍵套用為遮蔽黑框並執行 200 DPI 重建
    await page.getByTestId('redact-apply-pii-btn').click();
    await expect(page.getByTestId('redact-box-list').locator('li')).toHaveCount(4);
    await page.getByTestId('redact-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const redactedBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const extracted = (await extractPdfText(redactedBytes))[0];
    expect(extracted).toBe('');
    expect(extracted).not.toContain('A123456789');
    expect(extracted).not.toContain('F123456784');
    expect(extracted).not.toContain('0912');

    // 切換為純圖片掃描檔，驗證白話中文提示
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('file-input').setInputFiles(fixtures.scannedOnly);
    await expect(page.getByTestId('redact-summary')).toContainText('共 1 頁', { timeout: 20000 });
    await page.getByTestId('redact-scan-pii-btn').click();
    await expect(page.getByTestId('redact-pii-status')).toContainText(
      '此檔無可讀取文字，請改用手動框選或先執行 OCR',
    );

    // 驗證含 CropBox < MediaBox 的頁面在未手動框選該頁時仍會自動納入 200 DPI 轉圖重建，裁切外隱藏文字無法抽取
    const cropDoc = await PDFDocument.create();
    const p1 = cropDoc.addPage([595, 842]);
    p1.drawText('P1-TARGET', { x: 80, y: 700, size: 14 });
    const p2 = cropDoc.addPage([595, 842]);
    p2.drawText('P2-VISIBLE', { x: 200, y: 400, size: 14 });
    p2.drawText('P2-HIDDEN-OUTSIDE-CROP', { x: 10, y: 10, size: 14 });
    p2.setCropBox(100, 100, 395, 642);
    const cropPdfBytes = await cropDoc.save();

    await page.getByTestId('file-input').setInputFiles({
      name: 'cropped-hidden.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(cropPdfBytes),
    });
    await expect(page.getByTestId('redact-summary')).toContainText('共 2 頁', { timeout: 20000 });

    // 僅在第 1 頁手動畫一個黑框（不手動處理第 2 頁，也不勾選全部轉影像）
    const stage = page.getByTestId('redact-stage-canvas');
    await stage.scrollIntoViewIfNeeded();
    const boxRect = (await stage.boundingBox())!;
    await page.mouse.move(boxRect.x + boxRect.width * 0.1, boxRect.y + boxRect.height * 0.12);
    await page.mouse.down();
    await page.mouse.move(boxRect.x + boxRect.width * 0.5, boxRect.y + boxRect.height * 0.25);
    await page.mouse.up();
    await expect(page.getByTestId('redact-box-list').locator('li')).toHaveCount(1);

    await page.getByTestId('redact-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [cropDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const cropRedactedBytes = new Uint8Array(fs.readFileSync((await cropDl.path())!));
    const cropTexts = await extractPdfText(cropRedactedBytes);
    expect(cropTexts).toHaveLength(2);
    expect(cropTexts[0]).toBe('');
    expect(cropTexts[1]).toBe('');
    expect(cropTexts.join('')).not.toContain('P2-HIDDEN-OUTSIDE-CROP');

    await audit.assertClean();
  });

  test('全站民國年日期格式：浮水印插入日期、頁碼 {roc_date} 模板、簽名附加簽署日期皆正確渲染無缺字', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    // 1. 浮水印插入民國年今日日期
    await page.goto('/#/watermark');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('watermark-summary')).toContainText('共 3 頁');
    await page.getByTestId('wm-date-calendar').selectOption('roc');
    await page.getByTestId('wm-insert-date-btn').click();
    await expect(page.getByTestId('wm-text-input')).toHaveValue(/民國\s*\d+\s*年/);
    await page.getByTestId('wm-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [wmDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const wmTexts = await extractPdfText(new Uint8Array(fs.readFileSync((await wmDl.path())!)));
    expect(wmTexts[0]).toContain('民國');

    // 2. 頁碼套用 {roc_date} 模板
    await page.goto('/#/page-numbers');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('pagenum-summary')).toContainText('共 3 頁');
    await page.getByTestId('pagenum-format').fill('第 {n} / {total} 頁 · {roc_date}');
    await page.getByTestId('pagenum-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    const [pnDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const pnTexts = await extractPdfText(new Uint8Array(fs.readFileSync((await pnDl.path())!)));
    expect(pnTexts[0]).toContain('民國');
    expect(pnTexts[0]).toContain('第1/3頁');

    // 3. 簽名 PDF 附加民國年簽署日期（測試於 90° 旋轉頁）
    await page.goto('/#/sign');
    await page.getByTestId('file-input').setInputFiles(fixtures.rotatedPages);
    await expect(page.getByTestId('sign-summary')).toContainText('共 4 頁', { timeout: 20000 });
    await page.getByTestId('sign-next-page').click();

    const pad = page.getByTestId('sign-pad-canvas');
    await pad.scrollIntoViewIfNeeded();
    const padBox = (await pad.boundingBox())!;
    await page.mouse.move(padBox.x + padBox.width * 0.2, padBox.y + padBox.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(padBox.x + padBox.width * 0.6, padBox.y + padBox.height * 0.65);
    await page.mouse.up();
    await page.getByTestId('sign-place-drawn').click();

    await page.getByTestId('sign-date-enable').check();
    await page.getByTestId('sign-date-calendar').selectOption('roc');
    await page.getByTestId('sign-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [signDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const signTexts = await extractPdfText(new Uint8Array(fs.readFileSync((await signDl.path())!)));
    expect(signTexts[1]).toContain('民國');

    await audit.assertClean();
  });
});
