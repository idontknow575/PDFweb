export type DateCalendarMode = 'roc' | 'roc-short' | 'gregorian';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 格式化台灣民國年日期（西元年 - 1911）
 * - long: 民國 115 年 12 月 29 日
 * - short: 115/12/29
 */
export function formatRocDate(date: Date = new Date(), style: 'long' | 'short' = 'long'): string {
  const rocYear = date.getFullYear() - 1911;
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (style === 'short') {
    return `${rocYear}/${pad2(month)}/${pad2(day)}`;
  }
  return `民國 ${rocYear} 年 ${month} 月 ${day} 日`;
}

/**
 * 格式化西元年日期
 * - short: 2026/12/29
 * - long: 2026 年 12 月 29 日
 */
export function formatGregorianDate(
  date: Date = new Date(),
  style: 'long' | 'short' = 'short',
): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (style === 'long') {
    return `${year} 年 ${month} 月 ${day} 日`;
  }
  return `${year}/${pad2(month)}/${pad2(day)}`;
}

export function formatCalendarDate(mode: DateCalendarMode, date: Date = new Date()): string {
  if (mode === 'roc') return formatRocDate(date, 'long');
  if (mode === 'roc-short') return formatRocDate(date, 'short');
  return formatGregorianDate(date, 'short');
}

/**
 * 展開頁碼文字模板：支援 {n}、{total}、{date}（西元 YYYY/MM/DD）與 {roc_date}（民國 YYY 年 M 月 D 日）
 */
export function expandPageNumberTemplate(
  template: string,
  pageNumber: number,
  totalDisplay: number,
  date: Date = new Date(),
): string {
  return template
    .replace(/\{n\}/g, String(pageNumber))
    .replace(/\{total\}/g, String(totalDisplay))
    .replace(/\{roc_date\}/g, formatRocDate(date, 'long'))
    .replace(/\{roc_date_short\}/g, formatRocDate(date, 'short'))
    .replace(/\{date\}/g, formatGregorianDate(date, 'short'));
}
