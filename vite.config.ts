import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';

const CSP_HEADER =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function walkFiles(dir: string, baseDir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      results.push(rel);
    }
  }
  return results;
}

function offlineManifestPlugin(): Plugin {
  return {
    name: 'zhimo-offline-manifest',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      if (!fs.existsSync(distDir)) return;

      const excluded = new Set(['_headers', 'sw.js', 'offline-manifest.json']);
      const allRelPaths = walkFiles(distDir, distDir)
        .filter((rel) => !excluded.has(rel) && !rel.endsWith('.map'))
        .sort();

      const hash = crypto.createHash('sha256');
      let totalBytes = 0;
      const files: Array<{ url: string; bytes: number }> = [];

      for (const rel of allRelPaths) {
        const full = path.join(distDir, rel);
        const content = fs.readFileSync(full);
        const bytes = content.length;
        totalBytes += bytes;
        hash.update(rel);
        hash.update(content);
        files.push({ url: `./${rel}`, bytes });
      }

      const indexEntry = files.find((f) => f.url === './index.html');
      if (indexEntry) {
        files.unshift({ url: './', bytes: indexEntry.bytes });
      }

      const buildVersion = `zhimo-pdf-${hash.digest('hex').slice(0, 12)}`;
      const coreFiles = files.filter((f) => !f.url.includes('/ocr/'));
      const ocrFiles = files.filter((f) => f.url.includes('/ocr/'));

      const manifest = {
        version: buildVersion,
        generatedAt: new Date().toISOString(),
        totalBytes,
        fileCount: files.length,
        categories: {
          core: {
            fileCount: coreFiles.length,
            totalBytes: coreFiles.reduce((sum, f) => sum + f.bytes, 0),
          },
          ocr: {
            fileCount: ocrFiles.length,
            totalBytes: ocrFiles.reduce((sum, f) => sum + f.bytes, 0),
          },
        },
        files,
      };

      fs.writeFileSync(
        path.join(distDir, 'offline-manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf8',
      );

      const swPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swSource = fs.readFileSync(swPath, 'utf8');
        const injected = swSource.replace("'__ZHIMO_BUILD_VERSION__'", JSON.stringify(buildVersion));
        fs.writeFileSync(swPath, injected, 'utf8');
      }
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-pdfjs': ['pdfjs-dist'],
        },
      },
    },
  },
  server: {
    headers: {
      'Content-Security-Policy': CSP_HEADER,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
    },
  },
  plugins: [offlineManifestPlugin()],
});
