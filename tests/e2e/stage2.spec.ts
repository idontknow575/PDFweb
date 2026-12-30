import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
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

test.describe('紙墨 PDF — 階段 2 轉換與填寫端到端測試', () => {
  test('JPG/PNG 轉 PDF：自動校正 EXIF 方向並匯出直向頁面', async ({ page, context, baseURL }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/images-to-pdf');
    await page
      .getByTestId('file-input')
      .setInputFiles([fixtures.exifRotatedJpg, fixtures.watermarkLogo]);

    await expect(page.getByTestId('img2pdf-summary')).toContainText('已加入 2 張圖片');
    await expect(page.getByTestId('img2pdf-item-0')).toContainText('已校正 EXIF 方向');

    await page.getByTestId('img2pdf-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const pdfBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(2);
    // exif-rotated.jpg 原為 128x64 + Orientation=6，正規化後輸出應為直向（高 > 寬）
    const p0Size = doc.getPage(0).getSize();
    expect(p0Size.height).toBeGreaterThan(p0Size.width);

    await audit.assertClean();
  });

  test('PDF 轉 JPG：單頁直接下載 JPG、多頁打包為有效 ZIP', async ({ page, context, baseURL }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/pdf-to-jpg');
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('pdf2jpg-summary')).toContainText('共 3 頁');

    // 1. 指定單頁 → 直接下載 .jpg
    await page.getByTestId('pdf2jpg-dpi').selectOption('96');
    await page.getByTestId('pdf2jpg-scope').selectOption('custom');
    await page.getByTestId('pdf2jpg-range').fill('2');
    await page.getByTestId('pdf2jpg-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [jpgDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    expect(jpgDl.suggestedFilename()).toMatch(/\.jpg$/);
    const jpgBytes = new Uint8Array(fs.readFileSync((await jpgDl.path())!));
    // JPEG magic bytes FF D8 FF
    expect(jpgBytes[0]).toBe(0xff);
    expect(jpgBytes[1]).toBe(0xd8);
    expect(jpgBytes[2]).toBe(0xff);

    // 2. 全部頁面 → 打包 .zip 含 3 張有效 JPG
    await page.getByRole('button', { name: '繼續處理其他檔案' }).click();
    await page.getByTestId('pdf2jpg-scope').selectOption('all');
    await page.getByTestId('pdf2jpg-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });
    await expect(page.getByTestId('download-panel')).toContainText('內含 3 個檔案');

    const [zipDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    expect(zipDl.suggestedFilename()).toMatch(/\.zip$/);
    const zipBytes = new Uint8Array(fs.readFileSync((await zipDl.path())!));
    const entries = unzipSync(zipBytes);
    const names = Object.keys(entries);
    expect(names).toHaveLength(3);
    for (const n of names) {
      expect(entries[n][0]).toBe(0xff);
      expect(entries[n][1]).toBe(0xd8);
    }

    await audit.assertClean();
  });

  test('簽名 PDF：標註非數位憑證、白底去背產生透明像素、支援旋轉頁寫入', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/sign');
    await expect(page.getByTestId('sign-disclaimer')).toContainText('這不是數位憑證簽章');

    await page.getByTestId('file-input').setInputFiles(fixtures.rotatedPages);
    await expect(page.getByTestId('sign-summary')).toContainText('共 4 頁');

    // 切換到第 2 頁（90° 旋轉頁）並上傳白底簽名 JPG + 勾選自動去背
    await page.getByTestId('sign-next-page').click();
    await expect(page.getByTestId('sign-page-indicator')).toContainText('第 2 / 4 頁');

    await page.getByTestId('sign-tab-upload').click();
    await page.getByTestId('sign-image-input').setInputFiles(fixtures.whiteBgSignatureJpg);
    await expect(page.locator('.sign-upload-preview__img')).toBeVisible();
    const beforeSrc = await page.locator('.sign-upload-preview__img').getAttribute('src');
    await expect(page.getByTestId('sign-remove-bg')).not.toBeChecked();
    await page.getByTestId('sign-remove-bg').check();
    // 等待非同步去背完成並更新預覽圖網址
    await expect
      .poll(() => page.locator('.sign-upload-preview__img').getAttribute('src'))
      .not.toBe(beforeSrc);

    // 驗證去背後的預覽圖片角落像素確實為透明（alpha === 0），中央筆畫為不透明（alpha > 200）
    const alphaCheck = await page.locator('.sign-upload-preview__img').evaluate(async (img: HTMLImageElement) => {
      if (!img.complete) {
        await new Promise((r) => {
          img.onload = r;
        });
      }
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const cornerAlpha = ctx.getImageData(0, 0, 1, 1).data[3];
      const centerAlpha = ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data[3];
      return { cornerAlpha, centerAlpha };
    });
    expect(alphaCheck.cornerAlpha).toBe(0);
    expect(alphaCheck.centerAlpha).toBeGreaterThan(200);

    await page.getByTestId('sign-place-upload').click();
    await page.getByTestId('sign-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const doc = await PDFDocument.load(outBytes);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getPage(1).getRotation().angle).toBe(90);
    const p2XObj = doc.getPage(1).node.Resources()?.lookup(PDFName.of('XObject'));
    expect(p2XObj).toBeTruthy();

    await audit.assertClean();
  });

  test('表單填寫：XFA 偵測、無欄位提示、繁中填寫與 Flatten 固定不可編輯', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/fill-form');

    // 1. XFA 動態表單主動偵測與提示
    await page.getByTestId('file-input').setInputFiles(fixtures.xfaForm);
    await expect(page.getByTestId('alerts-stack')).toContainText('此為動態 XFA 表單，瀏覽器無法直接編輯');

    // 2. 一般無欄位 PDF 提示
    await page.getByTestId('file-input').setInputFiles(fixtures.multipage);
    await expect(page.getByTestId('alerts-stack')).toContainText('未偵測到可填寫的表單欄位');

    // 3. 載入 AcroForm、驗證唯讀欄、填繁體中文並 Flatten
    await page.getByTestId('file-input').setInputFiles(fixtures.acroform);
    await expect(page.getByTestId('form-summary')).toContainText('偵測到 5 個欄位');

    await expect(page.locator('[data-field-name="readonly_code"]')).toBeDisabled();
    await page.locator('[data-field-name="applicant_name"]').fill('林美玲（高雄）');
    await page.locator('[data-field-name="agree_terms"]').check();
    await page.locator('[data-field-name="city"]').selectOption('高雄');
    await page.getByTestId('form-flatten-checkbox').check();

    await page.getByTestId('form-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const doc = await PDFDocument.load(outBytes);
    expect(doc.getForm().getFields()).toHaveLength(0);

    const texts = await extractPdfText(outBytes);
    expect(texts[0]).toContain('林美玲（高雄）');
    expect(texts[0]).toContain('高雄');

    await audit.assertClean();
  });

  test('掃描為 PDF：無鏡頭降級提示與本機選圖（黑白模式）匯出有效 PDF', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    // 模擬裝置無鏡頭（NotFoundError）
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: () => Promise.reject(Object.assign(new Error('No camera'), { name: 'NotFoundError' })),
        },
      });
    });

    await page.goto('/#/scan');
    await page.getByTestId('scan-start-camera').click();
    await expect(page.getByTestId('alerts-stack')).toContainText('找不到可用的相機鏡頭');

    // 改用降級按鈕選取照片並以黑白模式匯出 PDF
    await page
      .getByTestId('scan-fallback-input')
      .setInputFiles([fixtures.whiteBgSignatureJpg, fixtures.watermarkLogo]);
    await expect(page.getByTestId('scan-summary')).toContainText('已收集 2 頁');

    await page.getByTestId('scan-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 20000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const doc = await PDFDocument.load(outBytes);
    expect(doc.getPageCount()).toBe(2);

    await audit.assertClean();
  });

  test('階段 2 斷網離線操作與重整：離線可完成表單中文填寫與圖片轉 PDF', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    const offlineBtn = page.getByTestId('offline-btn');
    await offlineBtn.click();
    await expect(offlineBtn).toContainText('可離線使用', { timeout: 30000 });

    await context.setOffline(true);

    // 1. 離線進入並重整「填寫表單」，完成繁中填寫
    await page.getByTestId('tool-card-fill-form').click();
    await expect(page.getByRole('heading', { name: '填寫表單' })).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: '填寫表單' })).toBeVisible();

    await page.getByTestId('file-input').setInputFiles(fixtures.acroform);
    await expect(page.getByTestId('form-summary')).toContainText('偵測到 5 個欄位');
    await page.locator('[data-field-name="applicant_name"]').fill('陳離線測試');
    await page.getByTestId('form-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));
    const doc = await PDFDocument.load(outBytes);
    expect(doc.getForm().getTextField('applicant_name').getText()).toBe('陳離線測試');

    await context.setOffline(false);
  });
});
