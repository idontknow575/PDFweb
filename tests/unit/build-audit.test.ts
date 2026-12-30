import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(process.cwd());
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const CLOUDFLARE_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB

const EXPECTED_CSP =
  "Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe('建置產物、CSP、檔案大小與授權稽核', () => {
  it('dist/_headers 包含完整嚴格 CSP 且無外部網域', () => {
    const headersPath = path.join(DIST_DIR, '_headers');
    expect(fs.existsSync(headersPath)).toBe(true);
    const content = fs.readFileSync(headersPath, 'utf8');
    expect(content).toContain(EXPECTED_CSP);
    expect(content).not.toMatch(/https?:\/\//i);
  });

  it('dist/ 內每個單一檔案皆小於 Cloudflare Pages 25 MiB 限制', () => {
    const files = walkFiles(DIST_DIR);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const stat = fs.statSync(file);
      expect(stat.size, `${file} exceeds 25 MiB`).toBeLessThan(CLOUDFLARE_MAX_FILE_BYTES);
    }
  });

  it('未發佈 PDF 內嵌 JavaScript 沙盒元件，且已包含完整標準字型（含 LiberationSans）', () => {
    const files = walkFiles(DIST_DIR).map((f) => path.basename(f));
    expect(files.some((name) => name.includes('pdf.sandbox'))).toBe(false);
    expect(files.some((name) => name.includes('quickjs'))).toBe(false);
    expect(files.some((name) => name === 'LiberationSans-Regular.ttf')).toBe(true);
  });

  it('offline-manifest.json 存在且每個列出檔案均實際存在於 dist/', () => {
    const manifestPath = path.join(DIST_DIR, 'offline-manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      version: string;
      categories: {
        core: { fileCount: number; totalBytes: number };
        ocr: { fileCount: number; totalBytes: number };
      };
      files: Array<{ url: string; bytes: number }>;
    };
    expect(manifest.version).toMatch(/^zhimo-pdf-/);
    expect(manifest.files.length).toBeGreaterThan(10);
    expect(manifest.categories.core.fileCount).toBeGreaterThan(10);
    expect(manifest.categories.ocr.fileCount).toBeGreaterThanOrEqual(7);
    expect(manifest.categories.ocr.totalBytes).toBeGreaterThan(1_000_000);

    for (const item of manifest.files) {
      expect(item.url.startsWith('./')).toBe(true);
      const target = item.url === './' ? 'index.html' : item.url.slice(2);
      const fullPath = path.join(DIST_DIR, target);
      expect(fs.existsSync(fullPath), `Missing manifest asset: ${item.url}`).toBe(true);
    }

    // 確認 dist/sw.js 已自動注入與本次建置完全一致的版本雜湊
    const swContent = fs.readFileSync(path.join(DIST_DIR, 'sw.js'), 'utf8');
    expect(swContent).toContain(manifest.version);
    expect(swContent).not.toContain('__ZHIMO_BUILD_VERSION__');
  });

  it('所有直接與間接相依套件皆符合開源授權政策', () => {
    const output = execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'check-licenses.mjs')], {
      encoding: 'utf8',
    });
    expect(output).toContain('All packages use approved open-source licenses.');
  });
});
