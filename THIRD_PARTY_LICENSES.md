# 第三方元件授權清單

本專案本身採用 **GNU AGPL-3.0** 開源授權（見 [LICENSE](./LICENSE)）。
第三方元件接受所有常見開源授權（MIT、Apache-2.0、BSD、ISC、OFL、MPL-2.0、LGPL、GPL、AGPL），僅禁止專有或不可再散佈之授權。每次建置與測試皆透過 `npm run verify:licenses`（`scripts/check-licenses.mjs`）自動稽核 `package-lock.json`。

## 執行期前端相依套件（打包於網站內）

| 套件／元件 | 版本 | 授權 | 用途與理由 |
| --- | --- | --- | --- |
| `pdfjs-dist` | `6.5.438` | Apache-2.0 | PDF 解析、縮圖預覽與文字驗證（已修補 CVE-2026-16633；停用 PDF 內嵌 JavaScript，不發佈 `pdf.sandbox`／`quickjs-eval`） |
| `pdfjs-dist` 內附 WASM 解碼器（`jbig2`、`openjpeg`、`qcms`） | `6.5.438` | BSD-3-Clause / BSD-2-Clause / MIT / Apache-2.0 | 離線解碼 PDF 內嵌 JBIG2、JPEG2000 影像與色彩管理 |
| `pdfjs-dist` 內附標準字型（`Foxit*.pfb`、`LiberationSans-*.ttf`） | `6.5.438` | BSD-3-Clause（PDFium）／GPL-2.0-with-font-exception（Liberation） | 離線渲染未嵌入標準字型的 PDF，確保跨作業系統字形一致 |
| `@cantoo/pdf-lib` | `2.11.1` | MIT | 純前端（Web Worker 內）PDF 合併、拆分、整理、旋轉、裁剪、頁碼與浮水印處理 |
| `@cantoo/fontkit` | `2.0.12` | MIT | 搭配 `@cantoo/pdf-lib` 嵌入與子集化中文字型 |
| `@neslinesli93/qpdf-wasm`（QPDF `12.2.0`） | `0.3.1` | ISC（包裝）／Apache-2.0（上游 QPDF） | 獨立背景 Worker 內自託管 `qpdf.wasm`（1.27 MB），負責階段 3 的 AES-256 加密、解鎖、修復與結構壓縮 |
| `tesseract.js` + `tesseract.js-core` | `7.0.0` | Apache-2.0 | 按需自託管於 `public/vendor/ocr/`，於瀏覽器本機 Worker 執行繁體中文與英文 OCR 文字辨識（`workerBlobURL: false`） |
| `fflate` | `0.8.4` | MIT | 瀏覽器／Web Worker 端將拆分後的多份 PDF 打包為 ZIP（亦為 `@cantoo/pdf-lib` 原有相依，無新增額外套件） |
| `html-entities` | `2.6.3` | MIT | `@cantoo/pdf-lib` 宣告之 peer dependency |
| 其他間接相依（`culori`、`tslib`、`node-html-better-parser`、`brotli`、`dfa`、`restructure`、`base64-js`、`pako` 等） | 固定於 `package-lock.json` | MIT / ISC / BSD | 壓縮、字型解析與色彩轉換底層工具 |

## 內建字型資產

| 字型 | 來源 | 授權 | 用途 |
| --- | --- | --- | --- |
| 思源黑體繁體中文（`NotoSansTC-Regular.otf`） | [notofonts/noto-cjk](https://github.com/notofonts/noto-cjk)（SubsetOTF/TC） | SIL Open Font License 1.1（OFL-1.1） | 按需載入之自託管繁體中文字型，用於中文頁碼、浮水印、編輯標註、雙層 OCR PDF 文字層與測試檔產生（全文見 `public/fonts/OFL.txt`） |
| `tessdata_fast` 語言模型（`chi_tra.traineddata.gz`、`eng.traineddata.gz`） | [tesseract-ocr/tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) | Apache-2.0 | 自託管於 `public/vendor/ocr/tessdata/`，用於本機繁體中文（1.59 MB）與英文（1.87 MB）OCR 辨識 |

## 開發與測試相依套件（不發佈至線上靜態站台）

| 套件 | 版本 | 授權 | 用途與理由 |
| --- | --- | --- | --- |
| `vite` | `7.3.8` | MIT | 開發伺服器、動態分塊建置與 Web Worker 打包 |
| `typescript` | `5.9.3` | Apache-2.0 | 靜態型別檢查 |
| `vitest` | `5.1.2` | MIT | 單元測試、字型缺字檢查與建置產物稽核 |
| `@playwright/test` | `1.66.1` | Apache-2.0 | 真實瀏覽器端到端測試、網路請求監看、CSP 與斷網離線驗證 |
| `@types/node` | `26.6.12` | MIT | Node 建置與測試腳本型別定義 |

## 授權稽核指令

```bash
npm run verify:licenses
```
