/**
 * 全站網域與路由路徑單一設定檔（供前端路由、SEO meta 與建置期靜態預渲染共用）
 */

export const DEFAULT_SITE_ORIGIN = 'https://pdf.vellumchor.com';

function normalizeOrigin(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return DEFAULT_SITE_ORIGIN;
  return trimmed.replace(/\/+$/, '');
}

function readEnvSiteUrl(): string | undefined {
  // 同時相容 Vite 編譯期 import.meta.env 與 Node 建置腳本 process.env
  const viteEnv =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as unknown as { env?: Record<string, string | undefined> }).env === 'object'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SITE_URL
      : undefined;
  if (viteEnv) return viteEnv;

  const nodeProcess = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } })
    .process;
  return nodeProcess?.env?.VITE_SITE_URL;
}

export const SITE_ORIGIN = normalizeOrigin(readEnvSiteUrl());

export type ToolRouteId =
  | 'merge'
  | 'split'
  | 'organize'
  | 'rotate'
  | 'crop'
  | 'page-numbers'
  | 'watermark'
  | 'images-to-pdf'
  | 'pdf-to-jpg'
  | 'sign'
  | 'fill-form'
  | 'scan'
  | 'protect'
  | 'unlock'
  | 'repair'
  | 'compress'
  | 'to-markdown'
  | 'compare'
  | 'edit'
  | 'redact'
  | 'ocr'
  | 'id-copy'
  | 'packet'
  | 'nup';

export type RouteId = 'home' | 'privacy' | ToolRouteId;

export const ALL_ROUTE_IDS: readonly RouteId[] = [
  'home',
  'privacy',
  'id-copy',
  'packet',
  'nup',
  'merge',
  'split',
  'organize',
  'rotate',
  'crop',
  'page-numbers',
  'watermark',
  'images-to-pdf',
  'pdf-to-jpg',
  'sign',
  'fill-form',
  'scan',
  'protect',
  'unlock',
  'repair',
  'compress',
  'edit',
  'redact',
  'compare',
  'to-markdown',
  'ocr',
] as const;

const ROUTE_ID_SET = new Set<string>(ALL_ROUTE_IDS);

export function isValidRouteId(value: string): value is RouteId {
  return ROUTE_ID_SET.has(value);
}

/**
 * 統一採結尾帶斜線（trailing slash）的正式路徑，避免 Cloudflare Pages 產生 308 轉址或重複網址
 */
export function routeIdToPath(route: RouteId): string {
  return route === 'home' ? '/' : `/${route}/`;
}

export function routeIdToCanonicalUrl(route: RouteId, origin = SITE_ORIGIN): string {
  const base = normalizeOrigin(origin);
  return `${base}${routeIdToPath(route)}`;
}

function segmentToRouteId(segment: string): RouteId | null {
  const cleaned = segment.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!cleaned || cleaned === 'index.html') return 'home';
  if (cleaned !== 'home' && isValidRouteId(cleaned)) return cleaned;
  return null;
}

export interface ParsedRouteLocation {
  route: RouteId;
  canonicalPath: string;
  needsRedirect: boolean;
}

/**
 * 解析目前網址（支援正式 History 路徑與舊版 `#/xxx` Hash 書籤自動轉換）
 */
export function parseRouteFromLocation(pathname: string, hash: string): ParsedRouteLocation {
  if (hash && hash.startsWith('#/')) {
    const hashBody = hash.slice(2).split(/[?#]/, 1)[0];
    const fromHash = segmentToRouteId(hashBody) ?? 'home';
    return {
      route: fromHash,
      canonicalPath: routeIdToPath(fromHash),
      needsRedirect: true,
    };
  }

  const matched = segmentToRouteId(pathname);
  const route: RouteId = matched ?? 'home';
  const canonicalPath = routeIdToPath(route);
  const needsRedirect = pathname !== canonicalPath;
  return { route, canonicalPath, needsRedirect };
}
