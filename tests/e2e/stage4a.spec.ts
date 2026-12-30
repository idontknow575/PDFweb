import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { generateTestFixtures, type GeneratedFixtures } from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;

test.beforeAll(async () => {
  fixtures = await generateTestFixtures();
});

async function openWithPdfjs(bytes: Uint8Array) {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS_PATH,
    useSystemFonts: false,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  });
  const doc = await loadingTask.promise;
  return { doc, destroy: () => loadingTask.destroy() };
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

test.describe('紙墨 PDF — 階段 4A 進階功能端到端測試', () => {
  test('PDF 轉 Markdown：結構化標題／清單／表格抽取、安全預覽、下載 .md 與掃描檔提示', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/to-markdown');
    await expect(page.getByTestId('md-caveat')).toContainText('複雜版面、跨欄表格或公式可能不準');

    // 1. 結構化文字 PDF
    await page.getByTestId('file-input').setInputFiles(fixtures.structuredMarkdown);
    await expect(page.getByTestId('md-result-panel')).toBeVisible({ timeout: 20000 });

    const mdText = await page.getByTestId('md-source-textarea').inputValue();
    expect(mdText).toContain('# 年度專案執行報告');
    expect(mdText).toContain('## 核心交付項目');
    expect(mdText).toContain('- 瀏覽器本機處理引擎');
    expect(mdText).toContain('1. 完成自動化單元與端到端測試');
    expect(mdText).toContain('| --- | --- | --- |');

    // 2. 切換簡易預覽（確認安全渲染，不觸發任何 XSS 或 CSP 違規）
    await page.getByTestId('md-tab-preview').click();
    await expect(page.getByTestId('md-preview-box')).toBeVisible();
    await expect(page.getByTestId('md-preview-box').locator('h2').first()).toContainText(
      '年度專案執行報告',
    );
    await expect(page.getByTestId('md-preview-box').locator('table')).toBeVisible();

    // 3. 下載 .md 檔
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('md-download-btn').click(),
    ]);
    expect(dl.suggestedFilename()).toMatch(/\.md$/);
    const downloadedMd = fs.readFileSync((await dl.path())!, 'utf8');
    expect(downloadedMd).toContain('# 年度專案執行報告');

    // 4. 測試 4 欄有框線進度表（含垂直置中與格內多行），確認欄位與列對應正確不被拆散
    await page.getByTestId('file-input').setInputFiles(fixtures.borderedScheduleTable);
    await expect(page.getByTestId('md-source-textarea')).toHaveValue(
      /\| 第1週 \| 09\/08 \| 課程導論與環境建置<br>瀏覽器端架構概覽<br>期中專題分組說明 \| 王小明教授<br>李大華助教 \|/,
      { timeout: 20000 },
    );
    await page.getByTestId('md-tab-preview').click();
    await expect(page.getByTestId('md-preview-box').locator('tbody tr')).toHaveCount(3);

    // 5. 改上傳純圖片掃描檔，確認出現白話中文提示
    await page.getByTestId('file-input').setInputFiles(fixtures.scannedOnly);
    await expect(page.getByTestId('alerts-stack')).toContainText(
      '此檔可能是掃描圖片，請改用 OCR 工具處理',
      { timeout: 20000 },
    );

    await audit.assertClean();
  });

  test('比較 PDF：偵測頁數不一致、文字差異（+/-）與畫面像素差異（疊圖／並排）', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/compare');
    await page.getByTestId('compare-input-a').setInputFiles(fixtures.compareV1);
    await page.getByTestId('compare-input-b').setInputFiles(fixtures.compareV2);

    await expect(page.getByTestId('compare-panel')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('compare-page-mismatch')).toContainText('頁數不一致');

    // 文字差異模式
    await expect(page.getByTestId('compare-text-diff')).toContainText('三十日內完成匯款');
    await expect(page.getByTestId('compare-text-diff')).toContainText('十五日內完成匯款');
    await expect(page.getByTestId('compare-text-diff')).toContainText('新增條款');

    // 切至第 3 頁（修改版多出頁）
    await page.getByTestId('compare-next-page').click();
    await page.getByTestId('compare-next-page').click();
    await expect(page.getByTestId('compare-text-diff')).toContainText('多出的頁面');

    // 切回第 1 頁並切換「畫面差異（像素比對）」
    await page.getByTestId('compare-prev-page').click();
    await page.getByTestId('compare-prev-page').click();
    await page.getByTestId('compare-mode-visual').click();
    await expect(page.getByTestId('compare-visual-stats')).toContainText('差異像素', {
      timeout: 20000,
    });
    const visualStatsText = await page.getByTestId('compare-visual-stats').textContent();
    expect(visualStatsText).not.toContain('0%');

    // 切換並排檢視
    await page.getByTestId('compare-visual-side').click();
    await expect(page.getByTestId('compare-overlay-canvas')).toBeHidden();

    await audit.assertClean();
  });

  test('編輯 PDF：在 90° 旋轉頁疊加繁中文字、圖形、螢光標記與圖片並成功寫入', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/edit');
    await page.getByTestId('file-input').setInputFiles(fixtures.rotatedPages);
    await expect(page.getByTestId('edit-summary')).toContainText('共 4 頁', { timeout: 20000 });

    // 切到第 2 頁（90° 旋轉頁）
    await page.getByTestId('edit-next-page').click();
    await expect(page.getByTestId('edit-page-indicator')).toContainText('第 2 / 4 頁');

    // 新增繁體中文文字標註
    await page.getByTestId('edit-text-input').fill('旋轉頁繁中審核章');
    await page.getByTestId('edit-add-text-btn').click();

    // 新增螢光標記（透過畫布拖曳）
    await page.getByTestId('edit-tool-highlight').click();
    const canvas = page.getByTestId('edit-stage-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.38);
    await page.mouse.up();

    // 新增空心矩形（切換工具後重新量測畫布位置，避免左側收合造成座標位移）
    await page.getByTestId('edit-tool-rect').click();
    await canvas.scrollIntoViewIfNeeded();
    const rectBox = (await canvas.boundingBox())!;
    await page.mouse.move(rectBox.x + rectBox.width * 0.2, rectBox.y + rectBox.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(rectBox.x + rectBox.width * 0.5, rectBox.y + rectBox.height * 0.65);
    await page.mouse.up();

    // 插入圖片（PNG）
    await page.getByTestId('edit-tool-image').click();
    await page.getByTestId('edit-image-input').setInputFiles(fixtures.watermarkLogo);
    await expect(page.getByTestId('edit-ann-list').locator('li')).toHaveCount(4);

    // 儲存並下載
    await page.getByTestId('edit-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));

    const reloaded = await PDFDocument.load(outBytes);
    expect(reloaded.getPageCount()).toBe(4);
    expect(reloaded.getPage(1).getRotation().angle).toBe(90);
    const p2Res = reloaded.getPage(1).node.Resources();
    expect(p2Res?.lookup(PDFName.of('XObject'))).toBeDefined();

    const { doc, destroy } = await openWithPdfjs(outBytes);
    try {
      const p2Text = (await (await doc.getPage(2)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .replace(/\s+/g, '');
      expect(p2Text).toContain('旋轉頁繁中審核章');
    } finally {
      await destroy();
    }

    await audit.assertClean();
  });

  test('標記密文（強制安全驗證）：遮蔽頁文字完全無法抽取，且中繼資料／書籤／附件／註解徹底清除', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/#/redact');
    await expect(page.getByTestId('redact-warning')).toContainText(
      '下載前請務必開啟檔案自行確認遮蔽結果',
    );

    await page.getByTestId('file-input').setInputFiles(fixtures.sensitiveRedact);
    await expect(page.getByTestId('redact-summary')).toContainText('共 2 頁', { timeout: 20000 });

    // 在第 1 頁上方拖曳畫出涵蓋敏感文字的黑色遮蔽框
    const canvas = page.getByTestId('redact-stage-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.05);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.92, box.y + box.height * 0.24);
    await page.mouse.up();

    await expect(page.getByTestId('redact-box-list').locator('li')).toHaveCount(1);

    // 執行去識別化影像重建
    await page.getByTestId('redact-run-btn').click();
    await expect(page.getByTestId('download-panel')).toBeVisible({ timeout: 25000 });

    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-btn').click(),
    ]);
    const outBytes = new Uint8Array(fs.readFileSync((await dl.path())!));

    // 嚴格驗證：1) 原始位元組不含敏感文字／附件／註解
    const rawStr = Buffer.from(outBytes).toString('latin1');
    expect(rawStr).not.toContain('A123456789');
    expect(rawStr).not.toContain('SECRET_ATTACHMENT_TOKEN');
    expect(rawStr).not.toContain('SECRET_ANNOTATION_NOTE');

    // 2) 中繼資料全部空白
    const pdfLibDoc = await PDFDocument.load(outBytes, { updateMetadata: false });
    expect(pdfLibDoc.getPageCount()).toBe(2);
    expect(pdfLibDoc.getTitle() ?? '').toBe('');
    expect(pdfLibDoc.getAuthor() ?? '').toBe('');
    expect(pdfLibDoc.getSubject() ?? '').toBe('');
    expect(pdfLibDoc.getKeywords() ?? '').toBe('');
    expect(pdfLibDoc.getCreator() ?? '').toBe('');
    expect(pdfLibDoc.getProducer() ?? '').toBe('');

    // 3) pdfjs-dist 重新開啟：被遮蔽頁文字完全無法被抽取，且書籤／附件／兩頁註解全部清除
    const { doc, destroy } = await openWithPdfjs(outBytes);
    try {
      const p1Text = (await (await doc.getPage(1)).getTextContent()).items
        .map((it) => ('str' in it ? it.str : ''))
        .join('')
        .trim();
      expect(p1Text).toBe('');
      expect(p1Text).not.toContain('A123456789');
      expect(p1Text).not.toContain('機密資料');

      expect(await doc.getOutline()).toBeNull();
      expect(await doc.getAttachments()).toBeNull();
      expect(await (await doc.getPage(1)).getAnnotations()).toEqual([]);
      expect(await (await doc.getPage(2)).getAnnotations()).toEqual([]);
    } finally {
      await destroy();
    }

    await audit.assertClean();
  });

  test('離線驗收：快取完成後斷網重整，階段 4A 工具仍可正常操作', async ({
    page,
    context,
    baseURL,
  }) => {
    const audit = attachAudit(page, context, new URL(baseURL!).origin);
    await audit.initCsp();

    await page.goto('/');
    await page.getByTestId('offline-btn').click();
    await expect(page.getByTestId('offline-btn')).toContainText('可離線使用', { timeout: 60000 });

    // 切換為斷網模式並重整至階段 4A 工具
    await context.setOffline(true);

    await page.goto('/#/to-markdown');
    await page.reload();
    await page.getByTestId('file-input').setInputFiles(fixtures.structuredMarkdown);
    await expect(page.getByTestId('md-result-panel')).toBeVisible({ timeout: 20000 });
    expect(await page.getByTestId('md-source-textarea').inputValue()).toContain('# 年度專案執行報告');

    await page.goto('/#/redact');
    await page.reload();
    await page.getByTestId('file-input').setInputFiles(fixtures.sensitiveRedact);
    await expect(page.getByTestId('redact-summary')).toContainText('共 2 頁', { timeout: 20000 });

    await context.setOffline(false);
    await audit.assertClean();
  });
});
