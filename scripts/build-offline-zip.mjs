import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const releaseDir = path.join(rootDir, 'release');
const outputZipPath = path.join(releaseDir, 'zhimo-pdf-offline.zip');

if (!fs.existsSync(distDir)) {
  console.error('找不到 dist/ 目錄，請先執行 npm run build');
  process.exit(1);
}

// 簡易標準 ZIP 打包器（不依賴外部套件，支援 UTF-8 檔名與 Deflate 壓縮）
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = entry.data;
    const compressed = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = compressed.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : raw;
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central file header signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((entry.externalAttr || 0) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function walk(dir, baseDir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full, baseDir));
    } else if (entry.isFile()) {
      out.push({
        rel: path.relative(baseDir, full).replace(/\\/g, '/'),
        full,
      });
    }
  }
  return out;
}

const pythonServerScript = `#!/usr/bin/env python3
"""Edit PDF 離線版 Python 本機伺服器（套用與 _headers 相同的安全標頭與 CSP）"""
import http.server
import mimetypes
import os
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
HOST = "127.0.0.1"
ROOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")

mimetypes.add_type("application/javascript; charset=utf-8", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("font/otf", ".otf")
mimetypes.add_type("application/octet-stream", ".bcmap")
mimetypes.add_type("application/xml; charset=utf-8", ".xml")
mimetypes.add_type("application/manifest+json; charset=utf-8", ".webmanifest")

def load_headers():
    headers = {}
    headers_path = os.path.join(ROOT_DIR, "_headers")
    if not os.path.exists(headers_path):
        return headers
    in_global = False
    with open(headers_path, "r", encoding="utf-8") as f:
        for line in f:
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if not line[0].isspace():
                in_global = stripped == "/*"
                continue
            if in_global and ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip()] = v.strip()
    return headers

SECURITY_HEADERS = load_headers()

class SecureStaticHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        super().end_headers()

    def do_GET(self):
        if os.path.basename(self.path.split("?", 1)[0]) == "_headers":
            self.send_error(404)
            return
        super().do_GET()

if __name__ == "__main__":
    with socketserver.TCPServer((HOST, PORT), SecureStaticHandler) as httpd:
        print(f"Edit PDF 離線伺服器已啟動：http://{HOST}:{PORT}")
        print("已套用 Content-Security-Policy 安全標頭。按 Ctrl+C 可停止。")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\\n已停止伺服器。")
`;

const winBatScript = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動「Edit PDF」離線本機伺服器...
where node >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  start "" "http://127.0.0.1:4173"
  node start-server.mjs --root "%~dp0site" --port 4173 --host 127.0.0.1
  goto :eof
)
where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  start "" "http://127.0.0.1:4173"
  python start-server.py 4173
  goto :eof
)
echo 找不到 Node.js 或 Python 3。請先安裝其中任一環境，再重新執行此腳本。
pause
`;

const unixShScript = `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PORT="\${1:-4173}"
echo "正在啟動「Edit PDF」離線本機伺服器：http://127.0.0.1:\${PORT}"
if command -v node >/dev/null 2>&1; then
  exec node start-server.mjs --root "$(pwd)/site" --port "\${PORT}" --host 127.0.0.1
elif command -v python3 >/dev/null 2>&1; then
  exec python3 start-server.py "\${PORT}"
else
  echo "找不到 Node.js 或 Python 3，請先安裝其中任一環境。" >&2
  exit 1
fi
`;

const offlineReadme = `Edit PDF — 離線版使用說明
==========================

本壓縮檔包含「Edit PDF」靜態網站的完整程式、字型與 WebAssembly 元件。
所有 PDF 處理均在您的本機瀏覽器中完成，不需要網際網路連線，也不會上傳任何檔案。

為什麼需要啟動本機伺服器？
--------------------------
瀏覽器安全機制不允許直接用 file:// 開啟 ES 模組、Web Worker 與 Service Worker，
且本機伺服器會同時送出與線上版相同的 Content-Security-Policy (CSP) 安全標頭。

啟動方式
--------
【Windows】
1. 解壓縮本 ZIP 檔到任意資料夾。
2. 雙擊「啟動工具箱.bat」（會自動偵測 Node.js 或 Python 3，並開啟瀏覽器）。
3. 若瀏覽器未自動開啟，請手動前往：http://127.0.0.1:4173

【macOS / Linux】
1. 解壓縮本 ZIP 檔。
2. 在終端機執行：
   chmod +x start.sh
   ./start.sh
3. 用瀏覽器開啟：http://127.0.0.1:4173

手動指定埠號（例如 8080）
-------------------------
- Node.js：node start-server.mjs --root ./site --port 8080 --host 127.0.0.1
- Python 3：python3 start-server.py 8080

安全性說明
----------
- 伺服器僅監聽 127.0.0.1（僅限本機連線，不對外網開放）。
- 所有回應皆套用 site/_headers 內定義的 Content-Security-Policy。
`;

const serverScriptContent = fs.readFileSync(path.join(rootDir, 'scripts', 'serve-dist.mjs'));

const entries = [
  { name: 'zhimo-pdf-offline/start-server.mjs', data: serverScriptContent },
  { name: 'zhimo-pdf-offline/start-server.py', data: Buffer.from(pythonServerScript, 'utf8') },
  { name: 'zhimo-pdf-offline/啟動工具箱.bat', data: Buffer.from(winBatScript, 'utf8') },
  {
    name: 'zhimo-pdf-offline/start.sh',
    data: Buffer.from(unixShScript, 'utf8'),
    externalAttr: 0o100755 << 16,
  },
  { name: 'zhimo-pdf-offline/離線使用說明.txt', data: Buffer.from(offlineReadme, 'utf8') },
];

for (const file of walk(distDir, distDir)) {
  entries.push({
    name: `zhimo-pdf-offline/site/${file.rel}`,
    data: fs.readFileSync(file.full),
  });
}

fs.mkdirSync(releaseDir, { recursive: true });
const zipBuffer = createZip(entries);
fs.writeFileSync(outputZipPath, zipBuffer);

console.log(
  `已建立離線版 ZIP：${outputZipPath}（${(zipBuffer.length / (1024 * 1024)).toFixed(2)} MB，共 ${entries.length} 個檔案）`,
);
