export type DiffOpType = 'equal' | 'insert' | 'delete';

export interface DiffOp {
  type: DiffOpType;
  text: string;
}

export interface TextDiffResult {
  ops: DiffOp[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  hasChanges: boolean;
}

function normalizeLines(text: string): string[] {
  if (!text.trim()) return [];
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));
}

/**
 * 輕量純 TypeScript 行級 LCS 差異比對演算法（零外部相依）：
 * - 先裁切前後相同行以加速長文件比對
 * - 超過最大 DP 矩陣上限時自動退回線性分段比對，不卡瀏覽器
 */
export function diffTextLines(oldText: string, newText: string): TextDiffResult {
  const a = normalizeLines(oldText);
  const b = normalizeLines(newText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: 'equal', text: a[i] });
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length === 0 && midB.length === 0) {
    // identical middle
  } else if (midA.length === 0) {
    for (const line of midB) ops.push({ type: 'insert', text: line });
  } else if (midB.length === 0) {
    for (const line of midA) ops.push({ type: 'delete', text: line });
  } else if (midA.length * midB.length <= 400_000) {
    // 精確 LCS DP
    const m = midA.length;
    const n = midB.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'equal', text: midA[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: 'delete', text: midA[i] });
        i += 1;
      } else {
        ops.push({ type: 'insert', text: midB[j] });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: 'delete', text: midA[i++] });
    }
    while (j < n) {
      ops.push({ type: 'insert', text: midB[j++] });
    }
  } else {
    // 超長差異區段之線性回退策略，避免記憶體爆增
    for (const line of midA) ops.push({ type: 'delete', text: line });
    for (const line of midB) ops.push({ type: 'insert', text: line });
  }

  for (let i = a.length - suffix; i < a.length; i += 1) {
    ops.push({ type: 'equal', text: a[i] });
  }

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  for (const op of ops) {
    if (op.type === 'insert') addedCount += 1;
    else if (op.type === 'delete') removedCount += 1;
    else unchangedCount += 1;
  }

  return {
    ops,
    addedCount,
    removedCount,
    unchangedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
  };
}
