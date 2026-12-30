import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';

export interface RawTextItem {
  str: string;
  /** 視覺由左至右 X（pt，viewport scale=1） */
  x: number;
  /** 視覺由上至下 Y（pt，viewport scale=1，文字基線位置） */
  y: number;
  width: number;
  height: number;
  fontSize: number;
  hasEOL?: boolean;
}

export interface PageLineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PageTextInput {
  pageNumber: number;
  width: number;
  height: number;
  items: RawTextItem[];
  /** 由 page.getOperatorList() 擷取之視覺座標（由上至下）水平／垂直框線線段 */
  segments?: PageLineSegment[];
}

export interface MarkdownConversionResult {
  markdown: string;
  pageCount: number;
  totalChars: number;
  likelyScanned: boolean;
  detectedHeadings: number;
  detectedTables: number;
}

interface TextLine {
  y: number;
  xMin: number;
  xMax: number;
  fontSize: number;
  items: RawTextItem[];
  text: string;
}

interface BorderedTableBlock {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  markdown: string;
  consumedItems: Set<RawTextItem>;
}

// PDF.js 6.x OPS / DrawOPS 常數（固定不變的公開運算碼）
const OP_SAVE = 10;
const OP_RESTORE = 11;
const OP_TRANSFORM = 12;
const OP_MOVE_TO = 13;
const OP_LINE_TO = 14;
const OP_CLOSE_PATH = 18;
const OP_RECTANGLE = 19;
const OP_STROKE = 20;
const OP_CLOSE_STROKE = 21;
const OP_FILL = 22;
const OP_EO_FILL = 23;
const OP_FILL_STROKE = 24;
const OP_EO_FILL_STROKE = 25;
const OP_CLOSE_FILL_STROKE = 26;
const OP_CLOSE_EO_FILL_STROKE = 27;
const OP_END_PATH = 28;
const OP_CONSTRUCT_PATH = 91;

const DRAW_OP_MOVE_TO = 0;
const DRAW_OP_LINE_TO = 1;
const DRAW_OP_CURVE_TO = 2;
const DRAW_OP_QUAD_TO = 3;
const DRAW_OP_CLOSE_PATH = 4;

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function isStrokeOp(op: number): boolean {
  return (
    op === OP_STROKE ||
    op === OP_CLOSE_STROKE ||
    op === OP_FILL_STROKE ||
    op === OP_EO_FILL_STROKE ||
    op === OP_CLOSE_FILL_STROKE ||
    op === OP_CLOSE_EO_FILL_STROKE
  );
}

function isFillOnlyOp(op: number): boolean {
  return op === OP_FILL || op === OP_EO_FILL;
}

function collectAxisAlignedSegments(
  subpaths: Array<Array<[number, number]>>,
  paintOp: number,
  out: PageLineSegment[],
): void {
  const stroke = isStrokeOp(paintOp);
  const fillOnly = isFillOnlyOp(paintOp);
  if (!stroke && !fillOnly) return;

  for (const pts of subpaths) {
    if (pts.length < 2) continue;

    if (fillOnly) {
      // 許多 Word／Google Docs／Chrome 列印出的 PDF 會以「極細實心矩形」繪製表格框線
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [px, py] of pts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      const w = maxX - minX;
      const h = maxY - minY;
      if (w >= 10 && h > 0 && h <= 6) {
        const y = (minY + maxY) / 2;
        out.push({ x1: minX, y1: y, x2: maxX, y2: y });
      } else if (h >= 10 && w > 0 && w <= 6) {
        const x = (minX + maxX) / 2;
        out.push({ x1: x, y1: minY, x2: x, y2: maxY });
      }
      continue;
    }

    // 描邊路徑：擷取每條水平或垂直線段
    for (let i = 1; i < pts.length; i += 1) {
      const [x1, y1] = pts[i - 1];
      const [x2, y2] = pts[i];
      const dx = Math.abs(x2 - x1);
      const dy = Math.abs(y2 - y1);
      if (dy <= 1.5 && dx >= 8) {
        const y = (y1 + y2) / 2;
        out.push({ x1: Math.min(x1, x2), y1: y, x2: Math.max(x1, x2), y2: y });
      } else if (dx <= 1.5 && dy >= 8) {
        const x = (x1 + x2) / 2;
        out.push({ x1: x, y1: Math.min(y1, y2), x2: x, y2: Math.max(y1, y2) });
      }
    }
  }
}

function decodeDrawOpsSubpaths(
  data: ArrayLike<number>,
  ctm: Matrix6,
): Array<Array<[number, number]>> {
  const subpaths: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  let i = 0;
  const len = data.length;

  while (i < len) {
    const op = data[i++];
    if (op === DRAW_OP_MOVE_TO) {
      if (current.length >= 2) subpaths.push(current);
      const pt = applyMatrix(ctm, data[i++], data[i++]);
      current = [pt];
    } else if (op === DRAW_OP_LINE_TO) {
      const pt = applyMatrix(ctm, data[i++], data[i++]);
      current.push(pt);
    } else if (op === DRAW_OP_CURVE_TO) {
      i += 4;
      const pt = applyMatrix(ctm, data[i++], data[i++]);
      current.push(pt);
    } else if (op === DRAW_OP_QUAD_TO) {
      i += 2;
      const pt = applyMatrix(ctm, data[i++], data[i++]);
      current.push(pt);
    } else if (op === DRAW_OP_CLOSE_PATH) {
      if (current.length >= 2) {
        current.push(current[0]);
        subpaths.push(current);
      }
      current = [];
    } else {
      break;
    }
  }
  if (current.length >= 2) {
    subpaths.push(current);
  }
  return subpaths;
}

/**
 * 從 pdfjs-dist 頁面同時擷取文字（統一轉為視覺由上至下座標）與表格框線線段
 */
export async function extractPageStructure(
  page: PDFPageProxy,
  pageNumber: number,
): Promise<PageTextInput> {
  const vp = page.getViewport({ scale: 1 });
  const vpMatrix: Matrix6 = [
    vp.transform[0],
    vp.transform[1],
    vp.transform[2],
    vp.transform[3],
    vp.transform[4],
    vp.transform[5],
  ];

  const tc = await page.getTextContent();
  const items: RawTextItem[] = [];

  for (const raw of tc.items) {
    if (!('str' in raw)) continue;
    const tr = raw.transform as number[];
    const tx = multiplyMatrix(vpMatrix, [tr[0], tr[1], tr[2], tr[3], tr[4], tr[5]]);
    const fontSize = Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || raw.height || 12;
    items.push({
      str: raw.str,
      x: tx[4],
      y: tx[5],
      width: raw.width || 0,
      height: raw.height || fontSize,
      fontSize,
      hasEOL: raw.hasEOL,
    });
  }

  const segments: PageLineSegment[] = [];
  try {
    const opList = await page.getOperatorList();
    let ctm: Matrix6 = [...vpMatrix];
    const stack: Matrix6[] = [];
    let pendingSubpaths: Array<Array<[number, number]>> = [];
    let activePath: Array<[number, number]> = [];

    for (let i = 0; i < opList.fnArray.length; i += 1) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OP_SAVE) {
        stack.push([...ctm]);
      } else if (fn === OP_RESTORE) {
        if (stack.length > 0) ctm = stack.pop()!;
      } else if (fn === OP_TRANSFORM && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, [args[0], args[1], args[2], args[3], args[4], args[5]]);
      } else if (fn === OP_CONSTRUCT_PATH && Array.isArray(args) && args.length >= 2) {
        const paintOp = args[0] as number;
        const dataArr = args[1]?.[0] as ArrayLike<number> | undefined;
        if (dataArr && typeof dataArr.length === 'number') {
          const subs = decodeDrawOpsSubpaths(dataArr, ctm);
          collectAxisAlignedSegments(subs, paintOp, segments);
        }
      } else if (fn === OP_MOVE_TO && Array.isArray(args)) {
        if (activePath.length >= 2) pendingSubpaths.push(activePath);
        activePath = [applyMatrix(ctm, args[0], args[1])];
      } else if (fn === OP_LINE_TO && Array.isArray(args)) {
        activePath.push(applyMatrix(ctm, args[0], args[1]));
      } else if (fn === OP_RECTANGLE && Array.isArray(args)) {
        if (activePath.length >= 2) pendingSubpaths.push(activePath);
        activePath = [];
        const [rx, ry, rw, rh] = args as number[];
        const p1 = applyMatrix(ctm, rx, ry);
        const p2 = applyMatrix(ctm, rx + rw, ry);
        const p3 = applyMatrix(ctm, rx + rw, ry + rh);
        const p4 = applyMatrix(ctm, rx, ry + rh);
        pendingSubpaths.push([p1, p2, p3, p4, p1]);
      } else if (fn === OP_CLOSE_PATH) {
        if (activePath.length >= 2) {
          activePath.push(activePath[0]);
          pendingSubpaths.push(activePath);
        }
        activePath = [];
      } else if (isStrokeOp(fn) || isFillOnlyOp(fn)) {
        if (activePath.length >= 2) pendingSubpaths.push(activePath);
        activePath = [];
        collectAxisAlignedSegments(pendingSubpaths, fn, segments);
        pendingSubpaths = [];
      } else if (fn === OP_END_PATH) {
        pendingSubpaths = [];
        activePath = [];
      }
    }
  } catch {
    // 若個別 PDF 無法解析 operatorList，自動退回純文字座標推測模式
  }

  return {
    pageNumber,
    width: vp.width,
    height: vp.height,
    items,
    segments,
  };
}

// ==================================================
// 有框線表格偵測（從水平／垂直線段重組儲存格格線）
// ==================================================

interface HLine {
  y: number;
  x1: number;
  x2: number;
}

interface VLine {
  x: number;
  y1: number;
  y2: number;
}

function mergeHorizontalLines(raw: HLine[], posTol = 2.5, gapTol = 3.5): HLine[] {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const clusters: HLine[][] = [];

  for (const seg of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(seg.y - last[0].y) <= posTol) {
      last.push(seg);
    } else {
      clusters.push([seg]);
    }
  }

  const merged: HLine[] = [];
  for (const grp of clusters) {
    const avgY = grp.reduce((s, g) => s + g.y, 0) / grp.length;
    const byX = [...grp].sort((a, b) => a.x1 - b.x1);
    let curX1 = byX[0].x1;
    let curX2 = byX[0].x2;
    for (let i = 1; i < byX.length; i += 1) {
      if (byX[i].x1 <= curX2 + gapTol) {
        curX2 = Math.max(curX2, byX[i].x2);
      } else {
        merged.push({ y: avgY, x1: curX1, x2: curX2 });
        curX1 = byX[i].x1;
        curX2 = byX[i].x2;
      }
    }
    merged.push({ y: avgY, x1: curX1, x2: curX2 });
  }
  return merged;
}

function mergeVerticalLines(raw: VLine[], posTol = 2.5, gapTol = 3.5): VLine[] {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const clusters: VLine[][] = [];

  for (const seg of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(seg.x - last[0].x) <= posTol) {
      last.push(seg);
    } else {
      clusters.push([seg]);
    }
  }

  const merged: VLine[] = [];
  for (const grp of clusters) {
    const avgX = grp.reduce((s, g) => s + g.x, 0) / grp.length;
    const byY = [...grp].sort((a, b) => a.y1 - b.y1);
    let curY1 = byY[0].y1;
    let curY2 = byY[0].y2;
    for (let i = 1; i < byY.length; i += 1) {
      if (byY[i].y1 <= curY2 + gapTol) {
        curY2 = Math.max(curY2, byY[i].y2);
      } else {
        merged.push({ x: avgX, y1: curY1, y2: curY2 });
        curY1 = byY[i].y1;
        curY2 = byY[i].y2;
      }
    }
    merged.push({ x: avgX, y1: curY1, y2: curY2 });
  }
  return merged;
}

function clusterValues(vals: number[], tol = 3.5): number[] {
  if (vals.length === 0) return [];
  const sorted = [...vals].sort((a, b) => a - b);
  const groups: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const g = groups[groups.length - 1];
    if (sorted[i] - g[0] <= tol) {
      g.push(sorted[i]);
    } else {
      groups.push([sorted[i]]);
    }
  }
  return groups.map((g) => g.reduce((s, v) => s + v, 0) / g.length);
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').trim();
}

function joinLineItems(items: RawTextItem[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = '';
  let prevEnd: number | null = null;
  let prevFontSize = 12;

  for (const item of sorted) {
    const chunk = item.str;
    if (!chunk) continue;
    if (prevEnd !== null) {
      const gap = item.x - prevEnd;
      const spaceThreshold = Math.max(2, prevFontSize * 0.22);
      if (gap > spaceThreshold && !out.endsWith(' ') && !chunk.startsWith(' ')) {
        out += ' ';
      }
    }
    out += chunk;
    prevEnd = item.x + Math.max(item.width, chunk.length * item.fontSize * 0.45);
    prevFontSize = item.fontSize || prevFontSize;
  }

  return out.replace(/\s+/g, ' ').trim();
}

function groupIntoLines(items: RawTextItem[]): TextLine[] {
  const valid = items.filter((it) => it.str.trim().length > 0);
  if (valid.length === 0) return [];

  // 視覺由上至下座標：Y 由小到大即由上往下
  const sorted = [...valid].sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: RawTextItem[][] = [];

  for (const item of sorted) {
    const tol = Math.max(3, (item.fontSize || 12) * 0.45);
    let placed = false;
    for (let i = groups.length - 1; i >= Math.max(0, groups.length - 4); i -= 1) {
      const refY = groups[i][0].y;
      if (Math.abs(item.y - refY) <= tol) {
        groups[i].push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      groups.push([item]);
    }
  }

  return groups
    .map((grp) => {
      const lineItems = [...grp].sort((a, b) => a.x - b.x);
      const y = lineItems.reduce((s, i) => s + i.y, 0) / lineItems.length;
      const xMin = lineItems[0].x;
      const last = lineItems[lineItems.length - 1];
      const xMax = last.x + Math.max(last.width, 1);

      let weightedSize = 0;
      let totalWeight = 0;
      for (const it of lineItems) {
        const w = Math.max(1, it.str.trim().length);
        weightedSize += (it.fontSize || 12) * w;
        totalWeight += w;
      }
      const fontSize = totalWeight > 0 ? weightedSize / totalWeight : 12;

      return {
        y,
        xMin,
        xMax,
        fontSize,
        items: lineItems,
        text: joinLineItems(lineItems),
      };
    })
    .filter((l) => l.text.length > 0)
    .sort((a, b) => a.y - b.y);
}

function detectBorderedTables(
  items: RawTextItem[],
  segments: PageLineSegment[] | undefined,
): BorderedTableBlock[] {
  if (!segments || segments.length < 4) return [];

  const rawH: HLine[] = [];
  const rawV: VLine[] = [];
  for (const s of segments) {
    const dx = Math.abs(s.x2 - s.x1);
    const dy = Math.abs(s.y2 - s.y1);
    if (dy <= 1.5 && dx >= 10) {
      rawH.push({ y: (s.y1 + s.y2) / 2, x1: Math.min(s.x1, s.x2), x2: Math.max(s.x1, s.x2) });
    } else if (dx <= 1.5 && dy >= 10) {
      rawV.push({ x: (s.x1 + s.x2) / 2, y1: Math.min(s.y1, s.y2), y2: Math.max(s.y1, s.y2) });
    }
  }

  const hLines = mergeHorizontalLines(rawH);
  const vLines = mergeVerticalLines(rawV);
  if (hLines.length < 2 || vLines.length < 1) return [];

  // 透過交點建立相連元件（每張獨立表格為一個連通元件）
  const tol = 4;
  const hAdj: number[][] = hLines.map(() => []);
  const vAdj: number[][] = vLines.map(() => []);

  for (let hi = 0; hi < hLines.length; hi += 1) {
    const h = hLines[hi];
    for (let vi = 0; vi < vLines.length; vi += 1) {
      const v = vLines[vi];
      if (v.x >= h.x1 - tol && v.x <= h.x2 + tol && h.y >= v.y1 - tol && h.y <= v.y2 + tol) {
        hAdj[hi].push(vi);
        vAdj[vi].push(hi);
      }
    }
  }

  const seenH = new Uint8Array(hLines.length);
  const seenV = new Uint8Array(vLines.length);
  const tables: BorderedTableBlock[] = [];
  const globallyUsedItems = new Set<RawTextItem>();

  for (let startH = 0; startH < hLines.length; startH += 1) {
    if (seenH[startH] || hAdj[startH].length === 0) continue;

    const compH: HLine[] = [];
    const compV: VLine[] = [];
    const qH: number[] = [startH];
    const qV: number[] = [];
    seenH[startH] = 1;

    while (qH.length > 0 || qV.length > 0) {
      while (qH.length > 0) {
        const hi = qH.pop()!;
        compH.push(hLines[hi]);
        for (const vi of hAdj[hi]) {
          if (!seenV[vi]) {
            seenV[vi] = 1;
            qV.push(vi);
          }
        }
      }
      while (qV.length > 0) {
        const vi = qV.pop()!;
        compV.push(vLines[vi]);
        for (const hi of vAdj[vi]) {
          if (!seenH[hi]) {
            seenH[hi] = 1;
            qH.push(hi);
          }
        }
      }
    }

    const minX = Math.min(...compH.map((h) => h.x1), ...compV.map((v) => v.x));
    const maxX = Math.max(...compH.map((h) => h.x2), ...compV.map((v) => v.x));
    const minY = Math.min(...compH.map((h) => h.y), ...compV.map((v) => v.y1));
    const maxY = Math.max(...compH.map((h) => h.y), ...compV.map((v) => v.y2));
    const tableW = maxX - minX;
    const tableH = maxY - minY;
    if (tableW < 80 || tableH < 24) continue;

    // 過濾出實質構成列與欄的格線（忽略儲存格內極短的底線或裝飾線）
    const candidateYs = clusterValues(compH.map((h) => h.y), 3.5);
    const majorYs: number[] = [];
    for (const cy of candidateYs) {
      const span = compH
        .filter((h) => Math.abs(h.y - cy) <= 3.5)
        .reduce((s, h) => s + (h.x2 - h.x1), 0);
      if (span >= tableW * 0.45) {
        majorYs.push(cy);
      }
    }
    if (majorYs.length === 0 || majorYs[0] - minY > 6) majorYs.unshift(minY);
    if (maxY - majorYs[majorYs.length - 1] > 6) majorYs.push(maxY);
    const rowBounds = clusterValues(majorYs, 4);

    const candidateXs = clusterValues(compV.map((v) => v.x), 3.5);
    const majorXs: number[] = [];
    for (const cx of candidateXs) {
      const span = compV
        .filter((v) => Math.abs(v.x - cx) <= 3.5)
        .reduce((s, v) => s + (v.y2 - v.y1), 0);
      if (span >= tableH * 0.35) {
        majorXs.push(cx);
      }
    }
    if (majorXs.length === 0 || majorXs[0] - minX > 6) majorXs.unshift(minX);
    if (maxX - majorXs[majorXs.length - 1] > 6) majorXs.push(maxX);
    const colBounds = clusterValues(majorXs, 4);

    const numRows = rowBounds.length - 1;
    const numCols = colBounds.length - 1;
    if (numRows < 2 || numCols < 2) continue;

    // 篩選落於此表格邊界內的文字並直接依儲存格 (row, col) 歸類
    const tableItems: RawTextItem[] = [];
    for (const it of items) {
      if (globallyUsedItems.has(it) || !it.str.trim()) continue;
      const cx = it.x + Math.max(it.width, it.fontSize * 0.4) * 0.5;
      const cy = it.y - (it.fontSize || 12) * 0.32;
      if (cx >= minX - 4 && cx <= maxX + 4 && cy >= minY - 4 && cy <= maxY + 4) {
        tableItems.push(it);
      }
    }
    if (tableItems.length < 2) continue;

    const grid: RawTextItem[][][] = Array.from({ length: numRows }, () =>
      Array.from({ length: numCols }, () => []),
    );

    const findIndex = (val: number, bounds: number[]): number => {
      for (let idx = 0; idx < bounds.length - 1; idx += 1) {
        if (val >= bounds[idx] - 2 && val <= bounds[idx + 1] + 2) {
          return idx;
        }
      }
      if (val < bounds[0]) return 0;
      return bounds.length - 2;
    };

    for (const it of tableItems) {
      const cx = it.x + Math.max(it.width, it.fontSize * 0.4) * 0.5;
      const cy = it.y - (it.fontSize || 12) * 0.32;
      const r = findIndex(cy, rowBounds);
      const c = findIndex(cx, colBounds);
      grid[r][c].push(it);
    }

    const formattedRows: string[][] = [];
    for (let r = 0; r < numRows; r += 1) {
      const rowCells = grid[r].map((cellItems) => {
        if (cellItems.length === 0) return '';
        const cellLines = groupIntoLines(cellItems);
        const joined = cellLines.map((l) => escapeTableCell(l.text)).filter(Boolean).join('<br>');
        return joined;
      });
      if (rowCells.some((c) => c.length > 0)) {
        formattedRows.push(rowCells);
      }
    }

    if (formattedRows.length < 2) continue;

    // 至少要有兩欄具實質文字內容，才視為有效表格
    const nonEmptyCols = new Set<number>();
    for (const row of formattedRows) {
      row.forEach((cell, cIdx) => {
        if (cell.length > 0) nonEmptyCols.add(cIdx);
      });
    }
    if (nonEmptyCols.size < 2) continue;

    const header = formattedRows[0];
    const sep = header.map(() => '---');
    const mdLines = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...formattedRows.slice(1).map((r) => `| ${r.join(' | ')} |`),
    ];

    const consumedItems = new Set<RawTextItem>(tableItems);
    for (const it of tableItems) globallyUsedItems.add(it);

    tables.push({
      minX,
      maxX,
      minY,
      maxY,
      markdown: mdLines.join('\n'),
      consumedItems,
    });
  }

  return tables.sort((a, b) => a.minY - b.minY);
}

/**
 * 簡易雙欄版面偵測：
 * - 僅針對「文章型雙欄」（左右各佔寬幅且無 3+ 欄表格對齊結構）才先排左欄再排右欄
 * - 避免將無框線多欄表格或進度表誤拆為左／中／右獨立長區塊
 */
function orderItemsByColumns(items: RawTextItem[], pageWidth: number): RawTextItem[][] {
  const valid = items.filter((it) => it.str.trim().length > 0);
  if (valid.length < 6 || pageWidth <= 0) return [valid];

  // 若同行內常出現 3 個以上明顯欄位分群，代表此區塊屬於多欄表格，絕不可拆成雙欄
  const allLines = groupIntoLines(valid);
  let multiColLines = 0;
  for (const ln of allLines) {
    if (splitLineIntoCells(ln).length >= 3) {
      multiColLines += 1;
    }
  }
  if (allLines.length > 0 && multiColLines >= Math.max(2, allLines.length * 0.25)) {
    return [valid];
  }

  const mid = pageWidth * 0.5;
  const gutterHalf = Math.max(12, pageWidth * 0.03);
  const leftItems: RawTextItem[] = [];
  const rightItems: RawTextItem[] = [];
  const spanningItems: RawTextItem[] = [];

  for (const it of valid) {
    const endX = it.x + Math.max(it.width, 1);
    if (endX <= mid - gutterHalf) {
      leftItems.push(it);
    } else if (it.x >= mid + gutterHalf) {
      rightItems.push(it);
    } else {
      spanningItems.push(it);
    }
  }

  const leftLines = groupIntoLines(leftItems);
  const rightLines = groupIntoLines(rightItems);

  if (leftLines.length < 3 || rightLines.length < 3) return [valid];
  if (spanningItems.length > valid.length * 0.12) return [valid];

  // 若左側或右側本身又可切出多個子欄位（例如左邊是「週次＋日期」兩欄），屬於多欄表而非雙欄文章
  const leftMultiCol = leftLines.filter((l) => splitLineIntoCells(l).length >= 2).length;
  const rightMultiCol = rightLines.filter((l) => splitLineIntoCells(l).length >= 2).length;
  if (leftMultiCol >= leftLines.length * 0.4 || rightMultiCol >= rightLines.length * 0.4) {
    return [valid];
  }

  // 若左右欄皆為極短詞彙且逐行對齊（雙欄對照表），不拆欄以利交由表格辨識
  let alignedPairs = 0;
  for (const l of leftLines) {
    if (rightLines.some((r) => Math.abs(r.y - l.y) <= Math.max(4, l.fontSize * 0.45))) {
      alignedPairs += 1;
    }
  }
  const shorter = Math.min(leftLines.length, rightLines.length);
  const avgLeftLen = leftLines.reduce((s, l) => s + l.text.length, 0) / leftLines.length;
  const avgRightLen = rightLines.reduce((s, l) => s + l.text.length, 0) / rightLines.length;
  if (alignedPairs >= shorter * 0.85 && (avgLeftLen < 7 || avgRightLen < 7)) {
    return [valid];
  }

  // 視覺由上至下座標：頂部橫跨標題的 Y 小於左右欄第一行
  const firstColY = Math.min(leftLines[0].y, rightLines[0].y);
  const topSpan = spanningItems.filter((it) => it.y < firstColY - 4);
  const bottomSpan = spanningItems.filter((it) => !topSpan.includes(it));

  const chunks: RawTextItem[][] = [];
  if (topSpan.length > 0) chunks.push(topSpan);
  chunks.push(leftItems, rightItems);
  if (bottomSpan.length > 0) chunks.push(bottomSpan);
  return chunks;
}

function splitLineIntoCells(line: TextLine): Array<{ text: string; xMin: number; xMax: number }> {
  const cells: Array<{ items: RawTextItem[] }> = [];
  const gapThreshold = Math.max(14, line.fontSize * 1.45);

  for (const item of line.items) {
    if (cells.length === 0) {
      cells.push({ items: [item] });
      continue;
    }
    const prevCell = cells[cells.length - 1];
    const prevItem = prevCell.items[prevCell.items.length - 1];
    const prevEnd =
      prevItem.x + Math.max(prevItem.width, prevItem.str.length * prevItem.fontSize * 0.45);
    if (item.x - prevEnd >= gapThreshold) {
      cells.push({ items: [item] });
    } else {
      prevCell.items.push(item);
    }
  }

  return cells
    .map((c) => {
      const first = c.items[0];
      const last = c.items[c.items.length - 1];
      return {
        text: joinLineItems(c.items),
        xMin: first.x,
        xMax: last.x + Math.max(last.width, 1),
      };
    })
    .filter((c) => c.text.length > 0);
}

function normalizeListLine(text: string): { isList: boolean; formatted: string } {
  const bulletMatch = /^[•●▪◦·‣⁃\-–—\*]\s+(.+)$/.exec(text);
  if (bulletMatch) {
    return { isList: true, formatted: `- ${bulletMatch[1].trim()}` };
  }
  const numMatch = /^(\d{1,3})[.)、]\s*(.+)$/.exec(text);
  if (numMatch && numMatch[2].trim().length > 0) {
    return { isList: true, formatted: `${numMatch[1]}. ${numMatch[2].trim()}` };
  }
  const parenNum = /^[（(](\d{1,3})[）)]\s*(.+)$/.exec(text);
  if (parenNum && parenNum[2].trim().length > 0) {
    return { isList: true, formatted: `${parenNum[1]}. ${parenNum[2].trim()}` };
  }
  return { isList: false, formatted: text };
}

function computeMedianFontSize(pages: PageTextInput[]): number {
  const sizes: number[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      const len = item.str.trim().length;
      if (len === 0 || !item.fontSize || item.fontSize <= 0) continue;
      const bucket = Math.round(item.fontSize * 2) / 2;
      const repeats = Math.min(len, 20);
      for (let k = 0; k < repeats; k += 1) sizes.push(bucket);
    }
  }
  if (sizes.length === 0) return 12;
  sizes.sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)];
}

function convertBandItemsToBlocks(
  bandItems: RawTextItem[],
  pageWidth: number,
  medianBodySize: number,
  allowTwoColumn: boolean,
): { blocks: string[]; headings: number; tables: number } {
  const outBlocks: string[] = [];
  let headings = 0;
  let tables = 0;

  const columnChunks = allowTwoColumn ? orderItemsByColumns(bandItems, pageWidth) : [bandItems];

  for (const chunkItems of columnChunks) {
    const lines = groupIntoLines(chunkItems);
    if (lines.length === 0) continue;

    // 視覺由上至下：相鄰行距為 lines[i].y - lines[i - 1].y
    const gaps: number[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const g = lines[i].y - lines[i - 1].y;
      if (g > 2 && g < 120) gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : medianBodySize * 1.4;

    let idx = 0;
    let paragraphBuf: string[] = [];

    const flushParagraph = () => {
      if (paragraphBuf.length > 0) {
        outBlocks.push(paragraphBuf.join('\n'));
        paragraphBuf = [];
      }
    };

    while (idx < lines.length) {
      const line = lines[idx];
      const cells = splitLineIntoCells(line);

      // 無框線簡易對齊表格辨識（連續 >= 2 行、欄位數相同且 X 對齊）
      if (cells.length >= 2 && cells.length <= 8) {
        const tableRows: Array<Array<{ text: string; xMin: number; xMax: number }>> = [cells];
        let lookahead = idx + 1;
        while (lookahead < lines.length) {
          const nextLine = lines[lookahead];
          const gap = nextLine.y - lines[lookahead - 1].y;
          if (gap > medianGap * 2.4) break;
          const nextCells = splitLineIntoCells(nextLine);
          if (nextCells.length !== cells.length) break;
          const aligned = nextCells.every((nc, colIdx) => {
            const ref = cells[colIdx];
            return Math.abs(nc.xMin - ref.xMin) <= Math.max(45, line.fontSize * 3.5);
          });
          if (!aligned) break;
          tableRows.push(nextCells);
          lookahead += 1;
        }

        if (tableRows.length >= 2) {
          flushParagraph();
          const header = tableRows[0].map((c) => escapeTableCell(c.text));
          const sep = header.map(() => '---');
          const mdLines = [
            `| ${header.join(' | ')} |`,
            `| ${sep.join(' | ')} |`,
            ...tableRows
              .slice(1)
              .map((r) => `| ${r.map((c) => escapeTableCell(c.text)).join(' | ')} |`),
          ];
          outBlocks.push(mdLines.join('\n'));
          tables += 1;
          idx = lookahead;
          continue;
        }
      }

      // 清單判斷
      const listCheck = normalizeListLine(line.text);
      if (listCheck.isList) {
        flushParagraph();
        const listLines: string[] = [listCheck.formatted];
        let next = idx + 1;
        while (next < lines.length) {
          const nextCheck = normalizeListLine(lines[next].text);
          const gap = lines[next].y - lines[next - 1].y;
          if (!nextCheck.isList || gap > medianGap * 2.2) break;
          listLines.push(nextCheck.formatted);
          next += 1;
        }
        outBlocks.push(listLines.join('\n'));
        idx = next;
        continue;
      }

      // 標題判斷
      const sizeRatio = line.fontSize / Math.max(1, medianBodySize);
      const isShortEnough = line.text.length <= 80;
      if (isShortEnough && sizeRatio >= 1.12) {
        flushParagraph();
        const prefix = sizeRatio >= 1.48 ? '# ' : sizeRatio >= 1.24 ? '## ' : '### ';
        outBlocks.push(`${prefix}${line.text}`);
        headings += 1;
        idx += 1;
        continue;
      }

      // 一般內文段落
      if (paragraphBuf.length > 0 && idx > 0) {
        const gap = line.y - lines[idx - 1].y;
        if (gap > medianGap * 1.38) {
          flushParagraph();
        }
      }
      paragraphBuf.push(line.text);
      idx += 1;
    }

    flushParagraph();
  }

  return { blocks: outBlocks, headings, tables };
}

/**
 * 將從 pdfjs-dist 抽取的頁面文字（視覺由上至下座標）與表格框線轉為結構化 Markdown：
 * - 優先讀取 PDF 框線重組有框線表格儲存格 (row, col)，格內多行以 <br> 合併且不誤觸雙欄拆分
 * - 依中位數字級推斷 # / ## / ### 標題，依行距分段並辨識項目符號／編號清單
 * - 支援無框線簡易對齊表格還原與文章型雙欄版面閱讀順序整理
 */
export function convertPagesToMarkdown(pages: PageTextInput[]): MarkdownConversionResult {
  let totalChars = 0;
  for (const p of pages) {
    for (const it of p.items) {
      totalChars += it.str.replace(/\s+/g, '').length;
    }
  }

  const likelyScanned = pages.length > 0 && (totalChars < 15 || totalChars / pages.length < 4);

  if (totalChars === 0) {
    return {
      markdown: '',
      pageCount: pages.length,
      totalChars: 0,
      likelyScanned: true,
      detectedHeadings: 0,
      detectedTables: 0,
    };
  }

  const medianBodySize = computeMedianFontSize(pages);
  const pageBlocks: string[] = [];
  let detectedHeadings = 0;
  let detectedTables = 0;

  for (const page of pages) {
    const borderedTables = detectBorderedTables(page.items, page.segments);
    const consumed = new Set<RawTextItem>();
    for (const tbl of borderedTables) {
      for (const it of tbl.consumedItems) consumed.add(it);
    }

    const remainingItems = page.items.filter((it) => !consumed.has(it) && it.str.trim().length > 0);
    const outBlocks: string[] = [];

    if (borderedTables.length === 0) {
      const res = convertBandItemsToBlocks(remainingItems, page.width, medianBodySize, true);
      outBlocks.push(...res.blocks);
      detectedHeadings += res.headings;
      detectedTables += res.tables;
    } else {
      // 依有框線表格的垂直區間，將頁面上方／表格間／表格下方的文字依序交錯排列（並停用雙欄拆分以防錯亂）
      let cursorY = -Infinity;
      for (const tbl of borderedTables) {
        const aboveItems = remainingItems.filter((it) => it.y > cursorY && it.y < tbl.minY + 2);
        if (aboveItems.length > 0) {
          const res = convertBandItemsToBlocks(aboveItems, page.width, medianBodySize, false);
          outBlocks.push(...res.blocks);
          detectedHeadings += res.headings;
          detectedTables += res.tables;
        }
        outBlocks.push(tbl.markdown);
        detectedTables += 1;
        cursorY = tbl.maxY - 2;
      }

      const belowItems = remainingItems.filter((it) => it.y >= cursorY);
      if (belowItems.length > 0) {
        const res = convertBandItemsToBlocks(belowItems, page.width, medianBodySize, false);
        outBlocks.push(...res.blocks);
        detectedHeadings += res.headings;
        detectedTables += res.tables;
      }
    }

    if (outBlocks.length > 0) {
      pageBlocks.push(outBlocks.join('\n\n'));
    }
  }

  const markdown = pageBlocks.length > 1 ? pageBlocks.join('\n\n---\n\n') : (pageBlocks[0] ?? '');

  return {
    markdown,
    pageCount: pages.length,
    totalChars,
    likelyScanned,
    detectedHeadings,
    detectedTables,
  };
}

function appendSafeCellText(parent: HTMLElement, text: string): void {
  const parts = text.split(/<br\s*\/?>/i);
  parts.forEach((part, idx) => {
    if (idx > 0) {
      parent.append(document.createElement('br'));
    }
    parent.append(document.createTextNode(part));
  });
}

/**
 * 安全 Markdown DOM 預覽渲染器：
 * 僅使用 document.createElement 與 textContent / createTextNode，完全杜絕 XSS 與任何內聯樣式（100% 符合嚴格 CSP）
 */
export function renderSafeMarkdownPreview(markdown: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    if (line === '---') {
      frag.append(document.createElement('hr'));
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const tag = level === 1 ? 'h2' : level === 2 ? 'h3' : 'h4';
      const el = document.createElement(tag);
      el.textContent = headingMatch[2];
      frag.append(el);
      i += 1;
      continue;
    }

    // GFM 表格（安全支援格內 <br> 換行）
    if (
      line.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|[\s\-|:]+\|$/.test(lines[i + 1].trim())
    ) {
      const parseRow = (rowStr: string): string[] =>
        rowStr
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split(/(?<!\\)\|/)
          .map((c) => c.replace(/\\\|/g, '|').trim());

      const table = document.createElement('table');
      table.className = 'md-preview__table';
      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      for (const cell of parseRow(line)) {
        const th = document.createElement('th');
        appendSafeCellText(th, cell);
        headTr.append(th);
      }
      thead.append(headTr);

      const tbody = document.createElement('tbody');
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const tr = document.createElement('tr');
        for (const cell of parseRow(lines[i].trim())) {
          const td = document.createElement('td');
          appendSafeCellText(td, cell);
          tr.append(td);
        }
        tbody.append(tr);
        i += 1;
      }

      table.append(thead, tbody);
      frag.append(table);
      continue;
    }

    // 無序清單
    if (/^-\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^-\s+/.test(lines[i].trim())) {
        const li = document.createElement('li');
        li.textContent = lines[i].trim().replace(/^-\s+/, '');
        ul.append(li);
        i += 1;
      }
      frag.append(ul);
      continue;
    }

    // 有序清單
    if (/^\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol');
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const li = document.createElement('li');
        li.textContent = lines[i].trim().replace(/^\d+\.\s+/, '');
        ol.append(li);
        i += 1;
      }
      frag.append(ol);
      continue;
    }

    // 段落
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      lines[i].trim() !== '---' &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^-\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('|')
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    const p = document.createElement('p');
    p.textContent = pLines.join(' ');
    frag.append(p);
  }

  return frag;
}
