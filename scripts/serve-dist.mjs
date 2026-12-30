import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = fs.existsSync(path.join(__dirname, 'index.html'))
  ? __dirname
  : path.resolve(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.icc': 'application/vnd.iccprofile',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function parseHeadersFile(headersPath) {
  const headers = {};
  if (!fs.existsSync(headersPath)) {
    return headers;
  }
  const lines = fs.readFileSync(headersPath, 'utf8').split(/\r?\n/);
  let inGlobal = false;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      inGlobal = line.trim() === '/*';
      continue;
    }
    if (!inGlobal) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    if (key) headers[key] = val;
  }
  return headers;
}

function parseArgs(argv) {
  const opts = {
    host: '127.0.0.1',
    port: 4173,
    root: defaultRoot,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      opts.port = Number(argv[i + 1]);
      i += 1;
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[i + 1];
      i += 1;
    } else if (arg === '--root' && argv[i + 1]) {
      opts.root = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const rootDir = opts.root;
const securityHeaders = parseHeadersFile(path.join(rootDir, '_headers'));

if (!securityHeaders['Content-Security-Policy']) {
  securityHeaders['Content-Security-Policy'] =
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${opts.host}:${opts.port}`);
  let relPath = decodeURIComponent(reqUrl.pathname);
  if (relPath === '/' || relPath === '') {
    relPath = '/index.html';
  }

  // 防止路徑穿越與存取 _headers
  const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolvedRoot = path.resolve(rootDir);
  let resolvedFile = path.resolve(path.join(rootDir, safePath));

  // 支援靜態預渲染的多層目錄路徑（例如 /id-copy/ → dist/id-copy/index.html）
  if (
    resolvedFile.startsWith(resolvedRoot) &&
    fs.existsSync(resolvedFile) &&
    fs.statSync(resolvedFile).isDirectory()
  ) {
    const dirIndex = path.join(resolvedFile, 'index.html');
    if (fs.existsSync(dirIndex)) {
      if (!reqUrl.pathname.endsWith('/')) {
        res.writeHead(308, {
          ...securityHeaders,
          Location: `${reqUrl.pathname}/${reqUrl.search}`,
        });
        res.end();
        return;
      }
      resolvedFile = dirIndex;
    }
  }

  if (
    !resolvedFile.startsWith(resolvedRoot) ||
    path.basename(resolvedFile) === '_headers' ||
    !fs.existsSync(resolvedFile) ||
    fs.statSync(resolvedFile).isDirectory()
  ) {
    res.writeHead(404, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(resolvedFile).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl =
    ext === '.html' || path.basename(resolvedFile) === 'sw.js' || path.basename(resolvedFile) === 'offline-manifest.json'
      ? 'no-cache'
      : 'public, max-age=3600';

  const stat = fs.statSync(resolvedFile);
  res.writeHead(200, {
    ...securityHeaders,
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'Cache-Control': cacheControl,
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  fs.createReadStream(resolvedFile).pipe(res);
});

server.listen(opts.port, opts.host, () => {
  console.log(`Edit PDF 本機伺服器已啟動：http://${opts.host}:${opts.port}`);
  console.log(`靜態目錄：${rootDir}`);
  console.log('已套用與 _headers 相同的 Content-Security-Policy 安全標頭。按 Ctrl+C 可停止。');
});
