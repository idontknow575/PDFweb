import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { NOTO_FONT_PATH } from '../fixtures/generate-fixtures';

describe('思源黑體（Noto Sans TC）嵌入與缺字檢查', () => {
  it('能嵌入繁體中文常用字與台灣標點符號且無缺字，重新開啟後文字完整可抽取', async () => {
    expect(fs.existsSync(NOTO_FONT_PATH)).toBe(true);
    const fontBytes = fs.readFileSync(NOTO_FONT_PATH);

    const lines = [
      '紙墨 PDF 工具箱：臺灣繁體中文測試',
      '台北、臺中、臺南、高雄、花蓮、宜蘭',
      '統一發票、體檢表、契約書、身分證、新台幣 1,234 元',
      '功能：合併、拆分、整理、旋轉、裁剪、頁碼、浮水印',
      '簽名、表單、掃描、加密、解鎖、修復、壓縮、密文',
      '標點：「」『』（）【】《》、，。；：！？—…',
    ];

    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const embeddedFont = await doc.embedFont(fontBytes, { subset: true });

    // 直接透過底層 fontkit 驗證每個字元都有對應字形（glyph.id !== 0，代表非 .notdef 缺字）
    const rawFont = (
      embeddedFont as unknown as {
        embedder: { font: { glyphForCodePoint: (cp: number) => { id: number } | null } };
      }
    ).embedder.font;

    const missingChars: string[] = [];
    for (const line of lines) {
      for (const ch of line) {
        const cp = ch.codePointAt(0);
        if (cp === undefined) continue;
        const glyph = rawFont.glyphForCodePoint(cp);
        if (!glyph || glyph.id === 0) {
          missingChars.push(ch);
        }
      }
    }
    expect(missingChars).toEqual([]);

    const page = doc.addPage([595, 842]);
    lines.forEach((line, idx) => {
      page.drawText(line, {
        x: 40,
        y: 780 - idx * 32,
        size: 14,
        font: embeddedFont,
      });
    });

    const pdfBytes = await doc.save();
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);

    // 重新用 pdfjs-dist 開啟並驗證每一行文字都能完整抽取出（不依賴作業系統字型）
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBytes),
      useSystemFonts: false,
    });
    const pdf = await loadingTask.promise;
    try {
      expect(pdf.numPages).toBe(1);
      const p1 = await pdf.getPage(1);
      const content = await p1.getTextContent();
      const extracted = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join('')
        .replace(/\s+/g, '');

      for (const line of lines) {
        expect(extracted).toContain(line.replace(/\s+/g, ''));
      }
    } finally {
      await loadingTask.destroy();
    }
  });
});
