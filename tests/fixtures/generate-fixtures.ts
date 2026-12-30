import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  StandardFonts,
  degrees,
  rgb,
} from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
export const FIXTURES_DIR = path.join(__dirname, 'generated');
export const NOTO_FONT_PATH = path.join(rootDir, 'public', 'fonts', 'NotoSansTC-Regular.otf');

export interface GeneratedFixtures {
  dir: string;
  chineseText: string;
  multipage: string;
  rotatedPages: string;
  encrypted: string;
  corrupted: string;
  notAPdf: string;
  chineseFilename: string;
  watermarkLogo: string;
  large55Pages: string;
  acroform: string;
  xfaForm: string;
  exifRotatedJpg: string;
  whiteBgSignatureJpg: string;
  repairableXref: string;
  unrepairable: string;
  largeImagePdf: string;
  structuredMarkdown: string;
  scannedOnly: string;
  compareV1: string;
  compareV2: string;
  sensitiveRedact: string;
  borderedScheduleTable: string;
  ocrScanSample: string;
  taiwanPiiSample: string;
  idFrontImg: string;
  idBackImg: string;
  mixed5Pages: string;
}

/**
 * 產生標準 Baseline JPEG（純灰階單通道 8x8 MCU DC-only 編碼），可選擇寫入 EXIF Orientation（1–8）
 */
function createSampleJpeg(
  widthBlocks: number,
  heightBlocks: number,
  blockLuma: (bx: number, by: number) => number,
  exifOrientation?: number,
): Buffer {
  const width = widthBlocks * 8;
  const height = heightBlocks * 8;

  // 標準單色量化表（全設 16，方便 DC 編碼精準重現亮暗）
  const qt = Buffer.alloc(64, 16);

  // 標準 Luminance DC Huffman table (bits + vals)
  const dcBits = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
  const dcVals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const dcCodes: Array<[number, number]> = [
    [0x00, 2],
    [0x02, 3],
    [0x03, 3],
    [0x04, 3],
    [0x05, 3],
    [0x06, 3],
    [0x0e, 4],
    [0x1e, 5],
    [0x3e, 6],
    [0x7e, 7],
    [0xfe, 8],
    [0x1fe, 9],
  ];

  // 簡化 AC Huffman table：僅需 EOB (0x00 -> code 0, len 1)
  const acBits = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const acVals = [0x00];

  const outBits: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;
  const writeBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bitBuf = (bitBuf << 1) | ((val >>> i) & 1);
      bitCount += 1;
      if (bitCount === 8) {
        outBits.push(bitBuf);
        if (bitBuf === 0xff) outBits.push(0x00); // JPEG byte stuffing
        bitBuf = 0;
        bitCount = 0;
      }
    }
  };

  let prevDc = 0;
  for (let by = 0; by < heightBlocks; by += 1) {
    for (let bx = 0; bx < widthBlocks; bx += 1) {
      const luma = Math.max(0, Math.min(255, blockLuma(bx, by)));
      // 8x8 常數方塊的 DCT DC 係數 = 8 * (luma - 128)，量化步長 16 -> dc = round((luma - 128) / 2)
      const dc = Math.round((luma - 128) / 2);
      const diff = dc - prevDc;
      prevDc = dc;

      const absDiff = Math.abs(diff);
      const cat = absDiff === 0 ? 0 : Math.floor(Math.log2(absDiff)) + 1;
      const [hCode, hLen] = dcCodes[cat];
      writeBits(hCode, hLen);
      if (cat > 0) {
        const enc = diff > 0 ? diff : diff + ((1 << cat) - 1);
        writeBits(enc, cat);
      }
      // AC EOB (code 0, 1 bit)
      writeBits(0, 1);
    }
  }
  if (bitCount > 0) {
    writeBits((1 << (8 - bitCount)) - 1, 8 - bitCount);
  }

  const seg = (marker: number, payload: Buffer): Buffer => {
    const hdr = Buffer.alloc(4);
    hdr.writeUInt16BE(marker, 0);
    hdr.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([hdr, payload]);
  };

  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];

  // APP0 JFIF
  parts.push(
    seg(
      0xffe0,
      Buffer.from([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
    ),
  );

  // 可選 APP1 EXIF Orientation 標記（Little Endian TIFF）
  if (exifOrientation && exifOrientation >= 1 && exifOrientation <= 8) {
    const exif = Buffer.alloc(32);
    exif.write('Exif\0\0', 0, 'ascii');
    exif.write('II', 6, 'ascii'); // Little-endian
    exif.writeUInt16LE(42, 8);
    exif.writeUInt32LE(8, 10); // IFD0 offset
    exif.writeUInt16LE(1, 14); // 1 entry
    exif.writeUInt16LE(0x0112, 16); // Tag: Orientation
    exif.writeUInt16LE(3, 18); // Type: SHORT
    exif.writeUInt32LE(1, 20); // Count: 1
    exif.writeUInt16LE(exifOrientation, 24);
    exif.writeUInt32LE(0, 28); // Next IFD = 0
    parts.push(seg(0xffe1, exif));
  }

  // DQT (table 0)
  parts.push(seg(0xffdb, Buffer.concat([Buffer.from([0x00]), qt])));

  // SOF0 (8-bit, 1 grayscale component)
  const sof0 = Buffer.alloc(9);
  sof0[0] = 8;
  sof0.writeUInt16BE(height, 1);
  sof0.writeUInt16BE(width, 3);
  sof0[5] = 1; // 1 component
  sof0[6] = 1; // comp ID 1
  sof0[7] = 0x11; // 1x1 sampling
  sof0[8] = 0; // QT 0
  parts.push(seg(0xffc0, sof0));

  // DHT DC (class 0, id 0) & AC (class 1, id 0)
  parts.push(seg(0xffc4, Buffer.from([0x00, ...dcBits, ...dcVals])));
  parts.push(seg(0xffc4, Buffer.from([0x10, ...acBits, ...acVals])));

  // SOS + entropy-coded scan data + EOI
  parts.push(seg(0xffda, Buffer.from([0x01, 0x01, 0x00, 0x00, 0x3f, 0x00])));
  parts.push(Buffer.from(outBits));
  parts.push(Buffer.from([0xff, 0xd9]));

  return Buffer.concat(parts);
}

function createSamplePng(width = 48, height = 48): Buffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA

  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0;
    for (let x = 0; x < width; x += 1) {
      const off = 1 + x * 4;
      const border = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
      row[off] = border ? 191 : 25;
      row[off + 1] = border ? 70 : 93;
      row[off + 2] = border ? 54 : 99;
      row[off + 3] = 220;
    }
    rows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rows));

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function generateTestFixtures(): Promise<GeneratedFixtures> {
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });
  const fontBytes = fs.readFileSync(NOTO_FONT_PATH);

  // 1. 繁體中文測試 PDF
  const chinesePath = path.join(FIXTURES_DIR, 'chinese-text.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);
    const lines = [
      '紙墨 PDF 測試文件',
      '繁體中文：臺灣、臺北、臺中、高雄、統一發票',
      '金額：新台幣 1,234 元，隱私保護與離線運算測試。',
    ];
    lines.forEach((line, idx) => {
      page.drawText(line, {
        x: 50,
        y: 760 - idx * 32,
        size: 16,
        font,
        color: rgb(0.11, 0.14, 0.17),
      });
    });
    fs.writeFileSync(chinesePath, await doc.save());
  }

  // 2. 多頁 PDF（3 頁）
  const multipagePath = path.join(FIXTURES_DIR, 'multipage.pdf');
  {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.HelveticaBold);
    for (let i = 1; i <= 3; i += 1) {
      const page = doc.addPage([595, 842]);
      page.drawText(`MULTIPAGE-PAGE-${i}`, {
        x: 72,
        y: 720,
        size: 28,
        font: helv,
        color: rgb(0.1, 0.36, 0.39),
      });
      page.drawText(`Sample page ${i} of 3 for automated merge verification.`, {
        x: 72,
        y: 675,
        size: 14,
        font: helv,
      });
    }
    fs.writeFileSync(multipagePath, await doc.save());
  }

  // 3. 含旋轉頁面的 PDF（0°、90°、180°、270°）
  const rotatedPath = path.join(FIXTURES_DIR, 'rotated-pages.pdf');
  {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.HelveticaBold);
    const angles = [0, 90, 180, 270];
    for (const angle of angles) {
      const page = doc.addPage([595, 842]);
      page.setRotation(degrees(angle));
      page.drawText(`ROTATED-${angle}`, {
        x: 80,
        y: 700,
        size: 30,
        font: helv,
        color: rgb(0.75, 0.27, 0.21),
      });
    }
    fs.writeFileSync(rotatedPath, await doc.save());
  }

  // 4. 真實 AES-256 加密 PDF
  const encryptedPath = path.join(FIXTURES_DIR, 'encrypted.pdf');
  {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    page.drawText('Encrypted PDF Fixture', { x: 72, y: 720, size: 22, font: helv });
    doc.encrypt({
      userPassword: 'test-password',
      ownerPassword: 'owner-password',
    });
    fs.writeFileSync(encryptedPath, await doc.save());
  }

  // 5. 損壞的 PDF（有 %PDF- 標頭但內容截斷損毀）
  const corruptedPath = path.join(FIXTURES_DIR, 'corrupted.pdf');
  {
    const broken =
      '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [99 0 R] /Count ';
    fs.writeFileSync(corruptedPath, Buffer.from(broken, 'utf8'));
  }

  // 6. 非 PDF 檔（偽裝為 .pdf 副檔名的純文字檔）
  const notAPdfPath = path.join(FIXTURES_DIR, 'not-a-pdf.pdf');
  {
    fs.writeFileSync(
      notAPdfPath,
      Buffer.from('這不是 PDF 檔案，而是用來測試格式驗證的純文字檔。\n', 'utf8'),
    );
  }

  // 7. 中文檔名測試 PDF
  const chineseFilenamePath = path.join(FIXTURES_DIR, '中文檔名測試.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);
    page.drawText('中文檔名測試文件：確認上傳與合併保留中文檔名。', {
      x: 50,
      y: 740,
      size: 16,
      font,
    });
    fs.writeFileSync(chineseFilenamePath, await doc.save());
  }

  // 8. 浮水印測試用 PNG 圖檔
  const watermarkLogoPath = path.join(FIXTURES_DIR, 'watermark-logo.png');
  fs.writeFileSync(watermarkLogoPath, createSamplePng(64, 64));

  // 9. 55 頁多頁 PDF（超過 50 頁門檻，測試自動輕量模式與 IntersectionObserver 按需載入）
  const large55Path = path.join(FIXTURES_DIR, 'large-55pages.pdf');
  {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 55; i += 1) {
      const page = doc.addPage([595, 842]);
      page.drawText(`LARGE-PAGE-${i}`, { x: 72, y: 740, size: 22, font: helv });
    }
    fs.writeFileSync(large55Path, await doc.save());
  }

  // 10. AcroForm 測試表單 PDF（含文字、唯讀欄、核取方塊、單選按鈕、下拉選單）
  const acroformPath = path.join(FIXTURES_DIR, 'acroform.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);
    page.drawText('紙墨 PDF 表單填寫測試', { x: 50, y: 780, size: 18, font: noto });

    const form = doc.getForm();
    const nameField = form.createTextField('applicant_name');
    nameField.addToPage(page, { x: 50, y: 710, width: 260, height: 28 });

    const readonlyField = form.createTextField('readonly_code');
    readonlyField.setText('FORM-2026-001');
    readonlyField.enableReadOnly();
    readonlyField.addToPage(page, { x: 50, y: 660, width: 200, height: 26 });

    const agreeBox = form.createCheckBox('agree_terms');
    agreeBox.addToPage(page, { x: 50, y: 615, width: 20, height: 20 });

    const planRadio = form.createRadioGroup('plan_type');
    planRadio.addOptionToPage('Standard', page, { x: 50, y: 565, width: 18, height: 18 });
    planRadio.addOptionToPage('Pro', page, { x: 140, y: 565, width: 18, height: 18 });

    const cityDropdown = form.createDropdown('city');
    cityDropdown.addOptions(['台北', '台中', '高雄']);
    cityDropdown.addToPage(page, { x: 50, y: 505, width: 180, height: 28 });

    form.updateFieldAppearances(noto);
    fs.writeFileSync(acroformPath, await doc.save({ updateFieldAppearances: false }));
  }

  // 11. 動態 XFA 表單測試 PDF（於 AcroForm 寫入 /XFA stream 以驗證主動偵測）
  const xfaFormPath = path.join(FIXTURES_DIR, 'xfa-form.pdf');
  {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    page.drawText('Dynamic XFA Form Placeholder', { x: 60, y: 740, size: 18, font: helv });
    const form = doc.getForm();
    const xfaXml =
      '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"></template></xdp:xdp>';
    const xfaStream = doc.context.flateStream(xfaXml);
    const xfaRef = doc.context.register(xfaStream);
    form.acroForm.dict.set(PDFName.of('XFA'), xfaRef);
    fs.writeFileSync(xfaFormPath, await doc.save({ updateFieldAppearances: false }));
  }

  // 12. 含 EXIF Orientation=6（90° 順時針）的 JPEG（原始 128x64 橫向，正規化後應為 64x128 直向）
  const exifRotatedJpgPath = path.join(FIXTURES_DIR, 'exif-rotated.jpg');
  fs.writeFileSync(
    exifRotatedJpgPath,
    createSampleJpeg(16, 8, (bx, by) => (bx < 4 && by < 4 ? 40 : 220), 6),
  );

  // 13. 白底簽名測試 JPEG（純白背景 255 + 中央深色簽名筆畫 20，用於測試自動去背）
  const whiteBgSigPath = path.join(FIXTURES_DIR, 'white-bg-signature.jpg');
  fs.writeFileSync(
    whiteBgSigPath,
    createSampleJpeg(
      16,
      8,
      (bx, by) => (by >= 3 && by <= 4 && bx >= 3 && bx <= 12 ? 20 : 255),
    ),
  );

  // 14. 輕微損毀 xref 的可修復 PDF（偏移錯位 + 缺少 %%EOF）
  const repairableXrefPath = path.join(FIXTURES_DIR, 'repairable-xref.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);
    page.drawText('可修復測試文件：交叉參照表重建驗證', { x: 50, y: 740, size: 16, font: noto });
    const raw14 = await doc.save({ useObjectStreams: false });
    const text14 = Buffer.from(raw14).toString('latin1');
    const damaged = Buffer.from(
      '%CORRUPTED-OFFSET-PREFIX-BYTES-1234567890\n' + text14.replace('%%EOF', ''),
      'latin1',
    );
    fs.writeFileSync(repairableXrefPath, damaged);
  }

  // 15. 嚴重損毀無法修復的 PDF（有 %PDF- 標頭但物件完全截斷毀損）
  const unrepairablePath = path.join(FIXTURES_DIR, 'unrepairable.pdf');
  fs.writeFileSync(
    unrepairablePath,
    Buffer.from('%PDF-1.7\n%SEVERELY-CORRUPTED\n1 0 obj\n<< /Broken [ 1 2 3', 'utf8'),
  );

  // 16. 含高解析大圖與可選取繁中文字的壓縮測試 PDF（測試普通與強力壓縮）
  const largeImagePdfPath = path.join(FIXTURES_DIR, 'large-image.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);
    page.drawText('高解析圖片壓縮測試文件：文字必須維持可選取', {
      x: 45,
      y: 785,
      size: 16,
      font: noto,
    });
    // 建立一張 960x720 帶有豐富紋理雜訊的 RGB PNG（無損 Flate 佔用數百 KB，適合驗證強力重壓縮）
    const w = 960;
    const h = 720;
    const rows: Buffer[] = [];
    let seed = 1337;
    for (let y = 0; y < h; y += 1) {
      const row = Buffer.alloc(1 + w * 3);
      row[0] = 0;
      for (let x = 0; x < w; x += 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const noise = (seed >>> 24) & 0x3f;
        const off = 1 + x * 3;
        row[off] = ((x * 255) / w + noise) & 0xff;
        row[off + 1] = ((y * 255) / h + noise) & 0xff;
        row[off + 2] = (128 + noise) & 0xff;
      }
      rows.push(row);
    }
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
    const crc32 = (b: Buffer) => {
      let c = 0xffffffff;
      for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const mkChunk = (t: string, d: Buffer) => {
      const tb = Buffer.from(t, 'ascii');
      const lb = Buffer.alloc(4);
      lb.writeUInt32BE(d.length, 0);
      const cb = Buffer.alloc(4);
      cb.writeUInt32BE(crc32(Buffer.concat([tb, d])), 0);
      return Buffer.concat([lb, tb, d, cb]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2; // RGB（無透明通道，供強力模式直接壓成 JPEG）
    const bigPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mkChunk('IHDR', ihdr),
      mkChunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 0 })),
      mkChunk('IEND', Buffer.alloc(0)),
    ]);
    const embeddedBigPng = await doc.embedPng(bigPng);
    page.drawImage(embeddedBigPng, { x: 45, y: 260, width: 505, height: 378 });
    fs.writeFileSync(largeImagePdfPath, await doc.save({ useObjectStreams: false }));
  }

  // 17. 階段 4A：結構化 Markdown 轉換測試 PDF（含 H1/H2 標題、段落、項目符號、編號清單與簡易對齊表格）
  const structuredMarkdownPath = path.join(FIXTURES_DIR, 'structured-markdown.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);

    page.drawText('年度專案執行報告', { x: 56, y: 770, size: 24, font: noto });
    page.drawText('本報告整理本年度瀏覽器端系統開發與自動化驗證重點。', {
      x: 56,
      y: 726,
      size: 11,
      font: noto,
    });
    page.drawText('核心交付項目', { x: 56, y: 682, size: 16, font: noto });
    page.drawText('• 瀏覽器本機處理引擎', { x: 56, y: 650, size: 11, font: noto });
    page.drawText('• 離線快取自動版本更新機制', { x: 56, y: 630, size: 11, font: noto });
    page.drawText('1. 完成自動化單元與端到端測試', { x: 56, y: 590, size: 11, font: noto });
    page.drawText('2. 確認零外部網域與零資料上傳', { x: 56, y: 570, size: 11, font: noto });

    // 簡易三欄對齊表格
    const tableRows: Array<[number, string, string, string]> = [
      [510, '階段', '目前狀態', '功能說明'],
      [488, '階段三', '已完成', '加密解鎖修復壓縮'],
      [466, '階段四', '進行中', '標註密文比較轉換'],
    ];
    for (const [y, c1, c2, c3] of tableRows) {
      page.drawText(c1, { x: 56, y, size: 11, font: noto });
      page.drawText(c2, { x: 210, y, size: 11, font: noto });
      page.drawText(c3, { x: 360, y, size: 11, font: noto });
    }
    fs.writeFileSync(structuredMarkdownPath, await doc.save());
  }

  // 18. 階段 4A：純圖片掃描 PDF（無任何文字物件，用於測試 PDF 轉 Markdown 掃描檔提示）
  const scannedOnlyPath = path.join(FIXTURES_DIR, 'scanned-only.pdf');
  {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const jpgBytes = createSampleJpeg(16, 12, (bx, by) => ((bx + by) % 2 === 0 ? 180 : 230));
    const img = await doc.embedJpg(jpgBytes);
    page.drawImage(img, { x: 60, y: 240, width: 475, height: 360 });
    fs.writeFileSync(scannedOnlyPath, await doc.save());
  }

  // 19. 階段 4A：比較 PDF 測試檔（原版 2 頁 vs 修改版 3 頁，含文字差異與畫面色塊差異）
  const compareV1Path = path.join(FIXTURES_DIR, 'compare-v1.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const p1 = doc.addPage([595, 842]);
    p1.drawText('合約書版本一', { x: 60, y: 760, size: 20, font: noto });
    p1.drawText('甲方：紙墨科技股份有限公司', { x: 60, y: 715, size: 12, font: noto });
    p1.drawText('付款期限：三十日內完成匯款', { x: 60, y: 690, size: 12, font: noto });
    p1.drawRectangle({ x: 60, y: 500, width: 140, height: 70, color: rgb(0.12, 0.38, 0.56) });

    const p2 = doc.addPage([595, 842]);
    p2.drawText('第二頁附則條款內容維持不變', { x: 60, y: 740, size: 14, font: noto });
    fs.writeFileSync(compareV1Path, await doc.save());
  }

  const compareV2Path = path.join(FIXTURES_DIR, 'compare-v2.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const p1 = doc.addPage([595, 842]);
    p1.drawText('合約書版本二', { x: 60, y: 760, size: 20, font: noto });
    p1.drawText('甲方：紙墨科技股份有限公司', { x: 60, y: 715, size: 12, font: noto });
    p1.drawText('付款期限：十五日內完成匯款', { x: 60, y: 690, size: 12, font: noto });
    p1.drawText('新增條款：逾期每日加計違約金', { x: 60, y: 665, size: 12, font: noto });
    p1.drawRectangle({ x: 240, y: 480, width: 180, height: 95, color: rgb(0.75, 0.18, 0.14) });

    const p2 = doc.addPage([595, 842]);
    p2.drawText('第二頁附則條款內容維持不變', { x: 60, y: 740, size: 14, font: noto });

    const p3 = doc.addPage([595, 842]);
    p3.drawText('第三頁為修改版新增之附件頁', { x: 60, y: 740, size: 14, font: noto });
    fs.writeFileSync(compareV2Path, await doc.save());
  }

  // 20. 階段 4A：標記密文測試 PDF（含敏感文字、中繼資料、附件、書籤 Outlines 與頁面註解 Annots）
  const sensitiveRedactPath = path.join(FIXTURES_DIR, 'sensitive-redact.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });

    const p1 = doc.addPage([595, 842]);
    p1.drawText('機密資料：身分證字號 A123456789', { x: 60, y: 740, size: 18, font: noto });
    p1.drawText('公開說明：本段文字非機密可正常保留顯示', { x: 60, y: 420, size: 14, font: noto });

    const p2 = doc.addPage([595, 842]);
    p2.drawText('第二頁一般公告內容', { x: 60, y: 740, size: 14, font: noto });

    // 寫入敏感中繼資料
    doc.setTitle('極機密薪資清冊');
    doc.setAuthor('內部人資部');
    doc.setSubject('薪資與個資');
    doc.setKeywords(['機密', '個資']);
    doc.setCreator('SecretCreatorTool');
    doc.setProducer('SecretProducerEngine');

    // 嵌入機密附件
    await doc.attach(Buffer.from('SECRET_ATTACHMENT_TOKEN', 'utf8'), 'secret-attachment.txt', {
      mimeType: 'text/plain',
      description: '機密附件檔案',
    });

    // 寫入書籤（/Outlines）
    const outlineItemRef = doc.context.nextRef();
    const outlinesRef = doc.context.nextRef();
    doc.context.assign(
      outlineItemRef,
      doc.context.obj({
        Title: PDFHexString.fromText('機密章節書籤'),
        Parent: outlinesRef,
        Dest: [p1.ref, PDFName.of('Fit')],
      }),
    );
    doc.context.assign(
      outlinesRef,
      doc.context.obj({
        Type: PDFName.of('Outlines'),
        First: outlineItemRef,
        Last: outlineItemRef,
        Count: PDFNumber.of(1),
      }),
    );
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef);

    // 寫入頁面註解（/Annots）到第 1 頁與第 2 頁
    const annot1 = doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Text'),
        Rect: [50, 680, 74, 704],
        Contents: PDFHexString.fromText('SECRET_ANNOTATION_NOTE_P1'),
      }),
    );
    p1.node.set(PDFName.of('Annots'), doc.context.obj([annot1]));

    const annot2 = doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Text'),
        Rect: [50, 680, 74, 704],
        Contents: PDFHexString.fromText('SECRET_ANNOTATION_NOTE_P2'),
      }),
    );
    p2.node.set(PDFName.of('Annots'), doc.context.obj([annot2]));

    fs.writeFileSync(sensitiveRedactPath, await doc.save());
  }

  // 21. 階段 4A 表格修復驗證：4 欄有框線進度表（含垂直置中儲存格與格內多行繁中文字）
  const borderedScheduleTablePath = path.join(FIXTURES_DIR, 'bordered-schedule-table.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);

    page.drawText('115學年度課程進度表', { x: 40, y: 775, size: 18, font: noto });

    const colXs = [40, 100, 175, 430, 555];
    const rowYs = [740, 706, 626, 546, 486]; // PDF 由下往上座標（740 為最上緣，486 為最下緣）

    // 繪製全部水平與垂直表格框線
    for (const y of rowYs) {
      page.drawLine({
        start: { x: colXs[0], y },
        end: { x: colXs[colXs.length - 1], y },
        thickness: 1,
        color: rgb(0.2, 0.2, 0.2),
      });
    }
    for (const x of colXs) {
      page.drawLine({
        start: { x, y: rowYs[0] },
        end: { x, y: rowYs[rowYs.length - 1] },
        thickness: 1,
        color: rgb(0.2, 0.2, 0.2),
      });
    }

    // 表頭（y: 706..740）
    page.drawText('週次', { x: 52, y: 718, size: 11, font: noto });
    page.drawText('日期', { x: 120, y: 718, size: 11, font: noto });
    page.drawText('授課內容', { x: 190, y: 718, size: 11, font: noto });
    page.drawText('教授老師', { x: 445, y: 718, size: 11, font: noto });

    // 第 1 列（y: 626..706）：左側兩欄垂直置中，右側兩欄為多行文字
    page.drawText('第1週', { x: 50, y: 662, size: 11, font: noto });
    page.drawText('09/08', { x: 116, y: 662, size: 11, font: noto });
    page.drawText('課程導論與環境建置', { x: 190, y: 684, size: 11, font: noto });
    page.drawText('瀏覽器端架構概覽', { x: 190, y: 662, size: 11, font: noto });
    page.drawText('期中專題分組說明', { x: 190, y: 640, size: 11, font: noto });
    page.drawText('王小明教授', { x: 445, y: 674, size: 11, font: noto });
    page.drawText('李大華助教', { x: 445, y: 650, size: 11, font: noto });

    // 第 2 列（y: 546..626）
    page.drawText('第2週', { x: 50, y: 582, size: 11, font: noto });
    page.drawText('09/15', { x: 116, y: 582, size: 11, font: noto });
    page.drawText('PDF物件結構解析', { x: 190, y: 604, size: 11, font: noto });
    page.drawText('表格框線座標演算法', { x: 190, y: 582, size: 11, font: noto });
    page.drawText('實作演練與討論', { x: 190, y: 560, size: 11, font: noto });
    page.drawText('陳美玲教授', { x: 445, y: 594, size: 11, font: noto });
    page.drawText('張志強講師', { x: 445, y: 570, size: 11, font: noto });

    // 第 3 列（y: 486..546）
    page.drawText('第3週', { x: 50, y: 512, size: 11, font: noto });
    page.drawText('09/22', { x: 116, y: 512, size: 11, font: noto });
    page.drawText('離線快取與安全性設計', { x: 190, y: 524, size: 11, font: noto });
    page.drawText('CSP標頭驗證實務', { x: 190, y: 502, size: 11, font: noto });
    page.drawText('王小明教授', { x: 445, y: 512, size: 11, font: noto });

    page.drawText('備註：上課地點為工程館三樓視聽教室。', { x: 40, y: 445, size: 11, font: noto });

    fs.writeFileSync(borderedScheduleTablePath, await doc.save());
  }

  // 22. 階段 4B OCR 測試檔：純點陣圖片掃描 PDF（0 個文字物件，圖片含清晰黑白大字供 Tesseract 辨識）
  const ocrScanSamplePath = path.join(FIXTURES_DIR, 'ocr-scan-sample.pdf');
  {
    const FONT_5X7: Record<string, string[]> = {
      A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
      C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
      D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
      E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
      F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
      H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
      I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
      L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
      M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
      N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
      O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
      P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
      R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
      S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
      T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
      Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
      '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
      '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
      '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
      ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
    };

    const imgW = 860;
    const imgH = 340;
    const pixels = new Uint8Array(imgW * imgH * 3).fill(255);
    const drawBitmapText = (text: string, startX: number, startY: number, scale: number) => {
      let cx = startX;
      for (const ch of text) {
        const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
        for (let gy = 0; gy < 7; gy += 1) {
          for (let gx = 0; gx < 5; gx += 1) {
            if (glyph[gy][gx] !== '1') continue;
            for (let sy = 0; sy < scale; sy += 1) {
              for (let sx = 0; sx < scale; sx += 1) {
                const px = cx + gx * scale + sx;
                const py = startY + gy * scale + sy;
                if (px >= 0 && px < imgW && py >= 0 && py < imgH) {
                  const off = (py * imgW + px) * 3;
                  pixels[off] = 15;
                  pixels[off + 1] = 15;
                  pixels[off + 2] = 15;
                }
              }
            }
          }
        }
        cx += 7 * scale;
      }
    };

    drawBitmapText('ZHIMO PDF', 90, 75, 8);
    drawBitmapText('OCR TEST 2026', 90, 195, 7);

    // 編碼為標準 RGB PNG
    const scanRows: Buffer[] = [];
    for (let y = 0; y < imgH; y += 1) {
      const row = Buffer.alloc(1 + imgW * 3);
      row[0] = 0;
      row.set(pixels.subarray(y * imgW * 3, (y + 1) * imgW * 3), 1);
      scanRows.push(row);
    }
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
    const crc32 = (b: Buffer) => {
      let c = 0xffffffff;
      for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const mkChunk = (t: string, d: Buffer) => {
      const tb = Buffer.from(t, 'ascii');
      const lb = Buffer.alloc(4);
      lb.writeUInt32BE(d.length, 0);
      const cb = Buffer.alloc(4);
      cb.writeUInt32BE(crc32(Buffer.concat([tb, d])), 0);
      return Buffer.concat([lb, tb, d, cb]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(imgW, 0);
    ihdr.writeUInt32BE(imgH, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const scanPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mkChunk('IHDR', ihdr),
      mkChunk('IDAT', zlib.deflateSync(Buffer.concat(scanRows))),
      mkChunk('IEND', Buffer.alloc(0)),
    ]);

    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const embedded = await doc.embedPng(scanPng);
    page.drawImage(embedded, { x: 40, y: 480, width: 515, height: 204 });
    fs.writeFileSync(ocrScanSamplePath, await doc.save());
  }

  // 23. 階段 5A 台灣個資偵測測試 PDF（含有效與無效檢查碼身分證字號、多格式與分散文字框手機號碼）
  const taiwanPiiSamplePath = path.join(FIXTURES_DIR, 'taiwan-pii-sample.pdf');
  {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const noto = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.addPage([595, 842]);

    page.drawText('人事資料核對表（個資測試文件）', { x: 56, y: 770, size: 16, font: noto });
    // 有效身分證字號 A123456789（檢查碼通過）與 F123456784（檢查碼通過）
    page.drawText('申請人身分證字號：A123456789', { x: 56, y: 720, size: 13, font: noto });
    page.drawText('保證人身分證字號：F123456784', { x: 56, y: 690, size: 13, font: noto });
    // 故意放入無效檢查碼字號 A123456780（應被自動過濾避免誤判）
    page.drawText('設備編號（非身分證）：A123456780', { x: 56, y: 660, size: 13, font: noto });
    // 連字號格式手機
    page.drawText('聯絡手機一：0912-345-678', { x: 56, y: 625, size: 13, font: noto });
    // 同列分散文字框手機（模擬 PDF 將手機號拆成多段）
    page.drawText('聯絡手機二：', { x: 56, y: 595, size: 13, font: noto });
    page.drawText('0987', { x: 140, y: 595, size: 13, font: noto });
    page.drawText('654', { x: 176, y: 595, size: 13, font: noto });
    page.drawText('321', { x: 204, y: 595, size: 13, font: noto });

    fs.writeFileSync(taiwanPiiSamplePath, await doc.save());
  }

  // 24. 階段 5B：模擬證件正／反面 PNG（428×270 px，符合 85.6×54 mm 比例）
  const idFrontImgPath = path.join(FIXTURES_DIR, 'id-front.png');
  fs.writeFileSync(idFrontImgPath, createSamplePng(428, 270));

  const idBackImgPath = path.join(FIXTURES_DIR, 'id-back.png');
  fs.writeFileSync(idBackImgPath, createSamplePng(428, 270));

  // 25. 階段 5B：5 頁奇數頁且含直向／橫向／90° 旋轉混排的多頁 PDF（供省紙排版 2合1→3張、4合1→2張測試）
  const mixed5PagesPath = path.join(FIXTURES_DIR, 'mixed-5pages.pdf');
  {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.HelveticaBold);
    const specs: Array<{ w: number; h: number; rot: number; label: string }> = [
      { w: 595, h: 842, rot: 0, label: 'MIXED-P1-PORTRAIT' },
      { w: 595, h: 842, rot: 0, label: 'MIXED-P2-PORTRAIT' },
      { w: 842, h: 595, rot: 0, label: 'MIXED-P3-LANDSCAPE' },
      { w: 595, h: 842, rot: 90, label: 'MIXED-P4-ROT90' },
      { w: 595, h: 842, rot: 0, label: 'MIXED-P5-PORTRAIT' },
    ];
    for (const spec of specs) {
      const page = doc.addPage([spec.w, spec.h]);
      if (spec.rot) page.setRotation(degrees(spec.rot));
      page.drawRectangle({
        x: 36,
        y: 36,
        width: spec.w - 72,
        height: spec.h - 72,
        borderWidth: 2,
        borderColor: rgb(0.1, 0.36, 0.39),
      });
      page.drawText(spec.label, {
        x: 72,
        y: Math.round(spec.h * 0.65),
        size: 26,
        font: helv,
        color: rgb(0.12, 0.16, 0.2),
      });
    }
    fs.writeFileSync(mixed5PagesPath, await doc.save());
  }

  return {
    dir: FIXTURES_DIR,
    chineseText: chinesePath,
    multipage: multipagePath,
    rotatedPages: rotatedPath,
    encrypted: encryptedPath,
    corrupted: corruptedPath,
    notAPdf: notAPdfPath,
    chineseFilename: chineseFilenamePath,
    watermarkLogo: watermarkLogoPath,
    large55Pages: large55Path,
    acroform: acroformPath,
    xfaForm: xfaFormPath,
    exifRotatedJpg: exifRotatedJpgPath,
    whiteBgSignatureJpg: whiteBgSigPath,
    repairableXref: repairableXrefPath,
    unrepairable: unrepairablePath,
    largeImagePdf: largeImagePdfPath,
    structuredMarkdown: structuredMarkdownPath,
    scannedOnly: scannedOnlyPath,
    compareV1: compareV1Path,
    compareV2: compareV2Path,
    sensitiveRedact: sensitiveRedactPath,
    borderedScheduleTable: borderedScheduleTablePath,
    ocrScanSample: ocrScanSamplePath,
    taiwanPiiSample: taiwanPiiSamplePath,
    idFrontImg: idFrontImgPath,
    idBackImg: idBackImgPath,
    mixed5Pages: mixed5PagesPath,
  };
}

// 若直接以 CLI 執行則立即產生所有測試檔
const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  generateTestFixtures().then((paths) => {
    console.log('已產生測試用範例 PDF 檔案於：', paths.dir);
  });
}
