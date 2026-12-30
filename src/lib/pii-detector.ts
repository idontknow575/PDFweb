import type { PageTextInput, RawTextItem } from './pdf-to-markdown';

export type PiiKind = 'tw-id' | 'tw-mobile';

export interface DetectedPiiMatch {
  id: string;
  kind: PiiKind;
  kindLabel: string;
  pageNumber: number; // 1-based
  maskedPreview: string;
  /** 正規化視覺座標（左上角原點，0..1） */
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
}

export interface PiiScanResult {
  matches: DetectedPiiMatch[];
  totalTextChars: number;
  hasTextLayer: boolean;
}

// 台灣內政部官方身分證／新式外來人口統一證號縣市英文字母對照表
const TW_ID_LETTER_CODE: Record<string, number> = {
  A: 10,
  B: 11,
  C: 12,
  D: 13,
  E: 14,
  F: 15,
  G: 16,
  H: 17,
  I: 34,
  J: 18,
  K: 19,
  L: 20,
  M: 21,
  N: 22,
  O: 35,
  P: 23,
  Q: 24,
  R: 25,
  S: 26,
  T: 27,
  U: 28,
  V: 29,
  W: 32,
  X: 30,
  Y: 31,
  Z: 33,
};

/**
 * 驗證台灣身分證字號（含 2021 新式統一證號性別碼 8/9）官方檢查碼
 */
export function validateTaiwanNationalId(raw: string): boolean {
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z][1289]\d{8}$/.test(code)) return false;

  const letterVal = TW_ID_LETTER_CODE[code[0]];
  if (letterVal === undefined) return false;

  const n1 = Math.floor(letterVal / 10);
  const n2 = letterVal % 10;
  const weights = [8, 7, 6, 5, 4, 3, 2, 1, 1];
  let sum = n1 * 1 + n2 * 9;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(code[i + 1]) * weights[i];
  }
  return sum % 10 === 0;
}

/**
 * 遮罩個資預覽字串（不於 UI 完整暴露敏感號碼）
 */
export function maskPiiValue(kind: PiiKind, raw: string): string {
  const compact = raw.replace(/[\s-]+/g, '').toUpperCase();
  if (kind === 'tw-id' && compact.length === 10) {
    return `${compact.slice(0, 3)}****${compact.slice(7)}`;
  }
  if (kind === 'tw-mobile' && compact.length === 10) {
    return `${compact.slice(0, 4)}-***-${compact.slice(7)}`;
  }
  return '***';
}

interface CharBox {
  char: string;
  x0: number;
  x1: number;
  yTop: number;
  yBottom: number;
  fontSize: number;
}

/**
 * 依字元碼位估算相對寬度權重（CJK／全形 1.0、ASCII 半形 0.55、空白 0.3），
 * 避免中英混排於同一 TextItem 時因等寬假設造成遮蔽框大幅偏移。
 */
function estimateCharWidthWeight(ch: string): number {
  if (/\s/.test(ch)) return 0.3;
  const code = ch.charCodeAt(0);
  if (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0x3000 && code <= 0x303f)
  ) {
    return 1.0;
  }
  return 0.55;
}

/**
 * 將同一列相鄰分散文字框依由左至右順序合併並保留每個字元的視覺 X/Y 座標，
 * 避免 PDF 將「0912」「-」「345」「-」「678」或「A123」「456789」拆成多個 text item 時漏抓。
 */
function buildVisualLineCharMaps(items: RawTextItem[]): Array<{ text: string; chars: CharBox[] }> {
  const valid = items.filter((it) => it.str.length > 0 && it.str.trim().length > 0);
  if (valid.length === 0) return [];

  const sorted = [...valid].sort((a, b) => a.y - b.y || a.x - b.x);
  const lineGroups: RawTextItem[][] = [];

  for (const item of sorted) {
    const tol = Math.max(3, (item.fontSize || 12) * 0.45);
    let placed = false;
    for (let i = lineGroups.length - 1; i >= Math.max(0, lineGroups.length - 4); i -= 1) {
      if (Math.abs(item.y - lineGroups[i][0].y) <= tol) {
        lineGroups[i].push(item);
        placed = true;
        break;
      }
    }
    if (!placed) lineGroups.push([item]);
  }

  return lineGroups.map((grp) => {
    const row = [...grp].sort((a, b) => a.x - b.x);
    const chars: CharBox[] = [];
    let text = '';
    let prevEndX: number | null = null;
    let prevFont = 12;

    for (const it of row) {
      const fontSize = Math.max(6, it.fontSize || 12);
      const len = it.str.length;
      const weights: number[] = new Array(len);
      let totalWeight = 0;
      for (let k = 0; k < len; k += 1) {
        const w = estimateCharWidthWeight(it.str[k]);
        weights[k] = w;
        totalWeight += w;
      }
      if (totalWeight <= 0) totalWeight = 1;

      const itemW = it.width && it.width > 0 ? it.width : totalWeight * fontSize * 0.92;
      if (prevEndX !== null) {
        const gap = it.x - prevEndX;
        // 寬間距補一個空白以便手機號「0912 345 678」等跨框格式能正確比對，超大欄間距則以「|」隔離避免跨欄誤拼
        if (gap > Math.max(18, prevFont * 2.2)) {
          text += '|';
          chars.push({
            char: '|',
            x0: prevEndX,
            x1: it.x,
            yTop: it.y - fontSize,
            yBottom: it.y + fontSize * 0.2,
            fontSize,
          });
        } else if (gap > Math.max(1.8, prevFont * 0.2)) {
          text += ' ';
          chars.push({
            char: ' ',
            x0: prevEndX,
            x1: it.x,
            yTop: it.y - fontSize,
            yBottom: it.y + fontSize * 0.2,
            fontSize,
          });
        }
      }

      const yTop = it.y - fontSize * 0.92;
      const yBottom = it.y + fontSize * 0.24;

      let cumWeight = 0;
      for (let k = 0; k < len; k += 1) {
        const ch = it.str[k];
        const x0 = it.x + (cumWeight / totalWeight) * itemW;
        cumWeight += weights[k];
        const x1 = it.x + (cumWeight / totalWeight) * itemW;
        text += ch;
        chars.push({
          char: ch,
          x0,
          x1,
          yTop,
          yBottom,
          fontSize,
        });
      }

      prevEndX = it.x + itemW;
      prevFont = fontSize;
    }

    return { text, chars };
  });
}

const TW_ID_REGEX = /(?<![A-Za-z0-9])([A-Za-z][1289]\d{8})(?![A-Za-z0-9])/g;
const TW_MOBILE_REGEX = /(?<!\d)(09\d{2}[\s-]?\d{3}[\s-]?\d{3})(?!\d)/g;

/**
 * 掃描多頁 PDF 文字層中的台灣身分證字號（含官方檢查碼驗證）與台灣手機號碼
 */
export function scanPagesForTaiwanPii(pages: PageTextInput[]): PiiScanResult {
  let totalTextChars = 0;
  const matches: DetectedPiiMatch[] = [];
  let seq = 1;

  for (const page of pages) {
    for (const it of page.items) {
      totalTextChars += it.str.replace(/\s+/g, '').length;
    }

    const pageW = Math.max(1, page.width);
    const pageH = Math.max(1, page.height);
    const visualLines = buildVisualLineCharMaps(page.items);

    for (const line of visualLines) {
      const pushMatch = (kind: PiiKind, startIdx: number, endIdx: number, raw: string) => {
        const slice = line.chars.slice(startIdx, endIdx);
        if (slice.length === 0) return;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let maxFontSize = 10;
        for (const c of slice) {
          if (c.x0 < minX) minX = c.x0;
          if (c.x1 > maxX) maxX = c.x1;
          if (c.yTop < minY) minY = c.yTop;
          if (c.yBottom > maxY) maxY = c.yBottom;
          if (c.fontSize > maxFontSize) maxFontSize = c.fontSize;
        }
        // 左右各外擴 0.3 * fontSize 安全出血（pt），避免漏遮且不過度吃到左側標籤
        const padX = Math.max(2, maxFontSize * 0.3);
        const padY = 2;
        const x0 = Math.max(0, minX - padX);
        const y0 = Math.max(0, minY - padY);
        const x1 = Math.min(pageW, maxX + padX);
        const y1 = Math.min(pageH, maxY + padY);

        matches.push({
          id: `pii-${seq++}`,
          kind,
          kindLabel: kind === 'tw-id' ? '身分證字號' : '手機號碼',
          pageNumber: page.pageNumber,
          maskedPreview: maskPiiValue(kind, raw),
          xRatio: x0 / pageW,
          yRatio: y0 / pageH,
          widthRatio: Math.max(0.02, (x1 - x0) / pageW),
          heightRatio: Math.max(0.015, (y1 - y0) / pageH),
        });
      };

      TW_ID_REGEX.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = TW_ID_REGEX.exec(line.text)) !== null) {
        if (validateTaiwanNationalId(m[1])) {
          pushMatch('tw-id', m.index, m.index + m[1].length, m[1]);
        }
      }

      TW_MOBILE_REGEX.lastIndex = 0;
      while ((m = TW_MOBILE_REGEX.exec(line.text)) !== null) {
        pushMatch('tw-mobile', m.index, m.index + m[1].length, m[1]);
      }
    }
  }

  return {
    matches,
    totalTextChars,
    hasTextLayer: totalTextChars >= 5,
  };
}
