import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  detectSupportedImageMime,
  readJpegExifOrientation,
} from '../../src/lib/image-processing';
import {
  computeRotatedImageDrawParams,
  fillFormPdf,
  imagesToPdf,
  inspectFormFields,
  signPdf,
} from '../../src/lib/stage2-ops';
import {
  NOTO_FONT_PATH,
  generateTestFixtures,
  type GeneratedFixtures,
} from '../fixtures/generate-fixtures';

const STANDARD_FONTS_PATH = `${path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts').replace(/\\/g, '/')}/`;

let fixtures: GeneratedFixtures;
let notoFontBytes: Uint8Array;

beforeAll(async () => {
  fixtures = await generateTestFixtures();
  notoFontBytes = new Uint8Array(fs.readFileSync(NOTO_FONT_PATH));
});

async function extractText(bytes: Uint8Array): Promise<string[]> {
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

describe('階段 2：轉換與填寫引擎單元測試', () => {
  it('圖片格式偵測與 EXIF Orientation 解析正確', () => {
    const exifJpg = new Uint8Array(fs.readFileSync(fixtures.exifRotatedJpg));
    const sigJpg = new Uint8Array(fs.readFileSync(fixtures.whiteBgSignatureJpg));
    const png = new Uint8Array(fs.readFileSync(fixtures.watermarkLogo));

    expect(detectSupportedImageMime(exifJpg)).toBe('image/jpeg');
    expect(detectSupportedImageMime(png)).toBe('image/png');
    expect(readJpegExifOrientation(exifJpg)).toBe(6);
    expect(readJpegExifOrientation(sigJpg)).toBe(1);
  });

  it('圖片轉 PDF：支援符合原尺寸、A4 自動方向與邊距設定', async () => {
    const jpgBytes = new Uint8Array(fs.readFileSync(fixtures.whiteBgSignatureJpg)); // 128 x 64
    const pngBytes = new Uint8Array(fs.readFileSync(fixtures.watermarkLogo)); // 64 x 64

    const fitRes = await imagesToPdf(
      [
        { name: '橫圖.jpg', bytes: jpgBytes, mimeType: 'image/jpeg' },
        { name: '方圖.png', bytes: pngBytes, mimeType: 'image/png' },
      ],
      { pageSize: 'fit', orientation: 'auto', margin: 'none' },
    );
    expect(fitRes.pageCount).toBe(2);
    const fitDoc = await PDFDocument.load(fitRes.bytes);
    const p0 = fitDoc.getPage(0).getSize();
    expect(p0.width).toBeCloseTo(128 * 0.75, 1);
    expect(p0.height).toBeCloseTo(64 * 0.75, 1);

    const a4Res = await imagesToPdf(
      [
        { name: '橫圖.jpg', bytes: jpgBytes, mimeType: 'image/jpeg' },
        { name: '方圖.png', bytes: pngBytes, mimeType: 'image/png' },
      ],
      { pageSize: 'a4', orientation: 'auto', margin: 'medium' },
    );
    const a4Doc = await PDFDocument.load(a4Res.bytes);
    // 第 1 頁為橫圖 + auto → 橫向 A4（寬 > 高）；第 2 頁為方圖 → 直向 A4（高 > 寬）
    expect(a4Doc.getPage(0).getSize().width).toBeGreaterThan(a4Doc.getPage(0).getSize().height);
    expect(a4Doc.getPage(1).getSize().height).toBeGreaterThan(a4Doc.getPage(1).getSize().width);
  });

  it('簽名 PDF：正確轉換 0° / 90° / 180° / 270° 旋轉頁座標並寫入圖片 XObject', async () => {
    const box = { x: 0, y: 0, width: 595, height: 842 };
    const place = { xRatio: 0.1, yRatio: 0.1, widthRatio: 0.2, heightRatio: 0.1 };

    expect(computeRotatedImageDrawParams(box, 0, place).rotateDeg).toBe(0);
    expect(computeRotatedImageDrawParams(box, 90, place)).toMatchObject({
      rotateDeg: -90,
      width: 842 * 0.2,
      height: 595 * 0.1,
    });
    expect(computeRotatedImageDrawParams(box, 180, place).rotateDeg).toBe(180);
    expect(computeRotatedImageDrawParams(box, 270, place)).toMatchObject({
      rotateDeg: 90,
      width: 842 * 0.2,
      height: 595 * 0.1,
    });

    const rotatedBytes = new Uint8Array(fs.readFileSync(fixtures.rotatedPages));
    const pngBytes = new Uint8Array(fs.readFileSync(fixtures.watermarkLogo));

    const res = await signPdf(
      { name: 'rotated-pages.pdf', bytes: rotatedBytes },
      [{ id: 'sig-1', bytes: pngBytes, mimeType: 'image/png' }],
      [{ assetId: 'sig-1', pageNumber: 0, ...place }],
    );

    expect(res.pageCount).toBe(4);
    expect(res.signedPagesCount).toBe(4);
    expect(res.totalSignaturesPlaced).toBe(4);

    const signedDoc = await PDFDocument.load(res.bytes);
    for (let i = 0; i < 4; i += 1) {
      const resources = signedDoc.getPage(i).node.Resources();
      const xObjects = resources?.lookup(PDFName.of('XObject'));
      expect(xObjects, `Page ${i + 1} should embed signature XObject`).toBeTruthy();
    }
  });

  it('表單填寫：支援繁體中文欄位、唯讀保護與 Flatten 固定不可編輯', async () => {
    const formBytes = new Uint8Array(fs.readFileSync(fixtures.acroform));
    const inspected = await inspectFormFields({ name: 'acroform.pdf', bytes: formBytes });

    expect(inspected.hasXfa).toBe(false);
    expect(inspected.fields).toHaveLength(5);
    expect(inspected.fields.find((f) => f.name === 'readonly_code')?.readOnly).toBe(true);

    // 1. 填寫中文（保留可編輯）
    const filled = await fillFormPdf(
      { name: 'acroform.pdf', bytes: formBytes },
      [
        { name: 'applicant_name', kind: 'text', value: '王小明（臺北）' },
        { name: 'readonly_code', kind: 'text', value: 'SHOULD-NOT-CHANGE' },
        { name: 'agree_terms', kind: 'checkbox', checked: true },
        { name: 'plan_type', kind: 'radio', value: 'Pro' },
        { name: 'city', kind: 'dropdown', value: '高雄' },
      ],
      { flatten: false, fontBytes: notoFontBytes },
    );

    const reopened = await PDFDocument.load(filled.bytes);
    const rForm = reopened.getForm();
    expect(rForm.getTextField('applicant_name').getText()).toBe('王小明（臺北）');
    expect(rForm.getTextField('readonly_code').getText()).toBe('FORM-2026-001');
    expect(rForm.getCheckBox('agree_terms').isChecked()).toBe(true);
    expect(rForm.getRadioGroup('plan_type').getSelected()).toBe('Pro');
    expect(rForm.getDropdown('city').getSelected()).toEqual(['高雄']);

    // 2. Flatten 固定為不可編輯後，欄位數為 0 且繁中文字仍可從頁面內容抽出
    const flattened = await fillFormPdf(
      { name: 'acroform.pdf', bytes: formBytes },
      [
        { name: 'applicant_name', kind: 'text', value: '王小明（臺北）' },
        { name: 'agree_terms', kind: 'checkbox', checked: true },
        { name: 'city', kind: 'dropdown', value: '高雄' },
      ],
      { flatten: true, fontBytes: notoFontBytes },
    );

    expect(flattened.flattened).toBe(true);
    const flatDoc = await PDFDocument.load(flattened.bytes);
    expect(flatDoc.getForm().getFields()).toHaveLength(0);

    const flatTexts = await extractText(flattened.bytes);
    expect(flatTexts[0]).toContain('王小明（臺北）');
    expect(flatTexts[0]).toContain('高雄');
  });

  it('表單偵測：主動辨識動態 XFA 表單並拒絕寫入', async () => {
    const xfaBytes = new Uint8Array(fs.readFileSync(fixtures.xfaForm));
    const inspected = await inspectFormFields({ name: 'xfa-form.pdf', bytes: xfaBytes });
    expect(inspected.hasXfa).toBe(true);

    await expect(
      fillFormPdf({ name: 'xfa-form.pdf', bytes: xfaBytes }, [], { flatten: false }),
    ).rejects.toThrow(/動態 XFA 表單/);
  });
});
