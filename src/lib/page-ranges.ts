import { PdfAppError } from '../types/pdf';

export interface SplitGroupSpec {
  label: string;
  pages: number[]; // 1-based page numbers
}

/**
 * 解析單組頁碼範圍字串，例如「1-3, 5, 8-10」
 * 回傳 1-based 頁碼陣列（依輸入順序、去除重複）
 */
export function parsePageRange(input: string, totalPages: number): number[] {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未輸入頁碼範圍',
      message: '請輸入至少一個有效的頁碼或範圍。',
      suggestion: '例如輸入「1-3, 5」代表第 1 至 3 頁與第 5 頁。',
    });
  }

  const tokens = trimmed
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const seen = new Set<number>();
  const pages: number[] = [];

  for (const token of tokens) {
    const rangeMatch = /^(\d+)\s*[-~～]\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        throw new PdfAppError({
          code: 'EMPTY_INPUT',
          title: '頁碼超出範圍',
          message: `範圍「${token}」超出本文件的總頁數（共 ${totalPages} 頁）。`,
          suggestion: `請輸入介於 1 到 ${totalPages} 之間的頁碼。`,
        });
      }
      if (start > end) {
        throw new PdfAppError({
          code: 'EMPTY_INPUT',
          title: '頁碼範圍順序不正確',
          message: `範圍「${token}」的起始頁大於結束頁。`,
          suggestion: `請改為「${end}-${start}」。`,
        });
      }
      for (let p = start; p <= end; p += 1) {
        if (!seen.has(p)) {
          seen.add(p);
          pages.push(p);
        }
      }
      continue;
    }

    if (/^\d+$/.test(token)) {
      const pageNum = Number(token);
      if (pageNum < 1 || pageNum > totalPages) {
        throw new PdfAppError({
          code: 'EMPTY_INPUT',
          title: '頁碼超出範圍',
          message: `第 ${pageNum} 頁不存在（本文件共 ${totalPages} 頁）。`,
          suggestion: `請輸入介於 1 到 ${totalPages} 之間的頁碼。`,
        });
      }
      if (!seen.has(pageNum)) {
        seen.add(pageNum);
        pages.push(pageNum);
      }
      continue;
    }

    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '頁碼格式無法辨識',
      message: `無法解析「${token}」。`,
      suggestion: '請使用數字與連字號，例如「1-3, 5, 7-9」。',
    });
  }

  if (pages.length === 0) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未選取任何頁面',
      message: '找不到可套用的頁碼。',
      suggestion: '請輸入有效頁碼，例如「1-3」。',
    });
  }

  return pages;
}

/**
 * 解析多組拆分規則：
 * - 每一行或每個分號「;」代表一份輸出 PDF
 * - 若使用者只輸入一行（例如「1-2, 4-5」），可選擇拆成多份或合併成單份
 */
export function parseSplitGroups(
  input: string,
  totalPages: number,
  commaAsSeparateFiles = true,
): SplitGroupSpec[] {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new PdfAppError({
      code: 'EMPTY_INPUT',
      title: '尚未輸入拆分範圍',
      message: '請輸入您要拆分的頁碼範圍。',
      suggestion: '例如輸入「1-2, 3-5」或每行一組範圍。',
    });
  }

  const rawGroups = commaAsSeparateFiles
    ? trimmed.split(/[\n;；,，]+/).map((s) => s.trim()).filter(Boolean)
    : trimmed.split(/[\n;；]+/).map((s) => s.trim()).filter(Boolean);

  return rawGroups.map((groupText) => {
    const pages = parsePageRange(groupText, totalPages);
    const label =
      pages.length === 1
        ? `第${pages[0]}頁`
        : `${pages[0]}-${pages[pages.length - 1]}`;
    return { label, pages };
  });
}
