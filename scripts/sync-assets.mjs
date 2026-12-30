import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pdfjsRoot = path.join(rootDir, 'node_modules', 'pdfjs-dist');
const targetRoot = path.join(rootDir, 'public', 'vendor', 'pdfjs');
const qpdfRoot = path.join(rootDir, 'node_modules', '@neslinesli93', 'qpdf-wasm', 'dist');
const qpdfTarget = path.join(rootDir, 'public', 'vendor', 'qpdf');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFilteredDir(srcDir, destDir, predicate = () => true) {
  if (!fs.existsSync(srcDir)) return;
  ensureDir(destDir);
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyFilteredDir(srcPath, destPath, predicate);
    } else if (entry.isFile() && predicate(entry.name)) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

fs.rmSync(targetRoot, { recursive: true, force: true });
ensureDir(targetRoot);

// 1. Copy PDF.js main worker ONLY (explicitly exclude pdf.sandbox.* since PDF JS execution is disabled)
fs.copyFileSync(
  path.join(pdfjsRoot, 'build', 'pdf.worker.min.mjs'),
  path.join(targetRoot, 'pdf.worker.min.mjs'),
);

// 2. Copy CMaps (required for CJK / Traditional Chinese text extraction and rendering)
copyFilteredDir(path.join(pdfjsRoot, 'cmaps'), path.join(targetRoot, 'cmaps'));

// 3. Copy Standard Fonts (including Foxit and LiberationSans for consistent cross-platform rendering)
copyFilteredDir(
  path.join(pdfjsRoot, 'standard_fonts'),
  path.join(targetRoot, 'standard_fonts'),
  (name) => !name.startsWith('LICENSE_'),
);

// 4. Copy ICC profiles
copyFilteredDir(path.join(pdfjsRoot, 'iccs'), path.join(targetRoot, 'iccs'));

// 5. Copy image/color WASM decoders ONLY (explicitly exclude quickjs-eval.* PDF JS sandbox)
copyFilteredDir(
  path.join(pdfjsRoot, 'wasm'),
  path.join(targetRoot, 'wasm'),
  (name) =>
    !name.startsWith('quickjs') &&
    !name.startsWith('LICENSE_'),
);

console.log('Synced self-hosted PDF.js assets to public/vendor/pdfjs');

// 6. Sync self-hosted QPDF WASM binary (lazy-loaded only in Stage 3 tools)
fs.rmSync(qpdfTarget, { recursive: true, force: true });
ensureDir(qpdfTarget);
fs.copyFileSync(
  path.join(qpdfRoot, 'qpdf.wasm'),
  path.join(qpdfTarget, 'qpdf.wasm'),
);
console.log('Synced self-hosted QPDF WASM to public/vendor/qpdf');

// 7. Sync self-hosted Tesseract.js worker & LSTM WASM cores (lazy-loaded only in Stage 4B OCR)
// 注意：保留 public/vendor/ocr/tessdata/ 中已內建的 tessdata_fast 語言包，不清空整個 ocr 目錄
const tessRoot = path.join(rootDir, 'node_modules', 'tesseract.js', 'dist');
const tessCoreRoot = path.join(rootDir, 'node_modules', 'tesseract.js-core');
const ocrTarget = path.join(rootDir, 'public', 'vendor', 'ocr');
ensureDir(ocrTarget);

fs.copyFileSync(
  path.join(tessRoot, 'worker.min.js'),
  path.join(ocrTarget, 'worker.min.js'),
);

for (const coreFile of [
  'tesseract-core-simd-lstm.js',
  'tesseract-core-simd-lstm.wasm',
  'tesseract-core-lstm.js',
  'tesseract-core-lstm.wasm',
]) {
  fs.copyFileSync(
    path.join(tessCoreRoot, coreFile),
    path.join(ocrTarget, coreFile),
  );
}
console.log('Synced self-hosted Tesseract.js worker and LSTM cores to public/vendor/ocr');
