# 紙墨 PDF — 本機離線 PDF 工具箱

一套完全在瀏覽器本機執行的靜態 PDF 工具箱，介面採用繁體中文（台灣用語）。
不設後端伺服器、不連外部 CDN、無廣告、無流量追蹤，支援 Service Worker 離線快取與獨立離線版 ZIP。

> **目前開發進度**：已完成**階段 0–4B 全套工具**、**階段 5A（指定目標大小壓縮、台灣個資檢查碼偵測密文、全站民國年日期格式）**與**階段 5B 生活辦件（證件影本、送件包整理、省紙排版）**。本專案採用 **GNU AGPL-3.0** 開源授權（詳見 [LICENSE](./LICENSE)）。

---

## 核心特色與安全承諾

- **純瀏覽器處理**：檔案、檔名、內容皆不離開您的電腦記憶體；重度 PDF 運算於 Web Worker 背景執行不卡畫面。
- **按需載入與記憶體管理**：各工具採動態載入不拖慢首頁，思源黑體僅在需要中文頁碼／浮水印時按需下載；切換或清空時自動釋放 Object URL、canvas 與 PDF.js 實例。
- **零外部網域載入**：`pdfjs-dist` Worker、CMaps、完整標準字型（含 `LiberationSans`）、WASM 解碼器與思源黑體（`NotoSansTC-Regular.otf`）全部自託管於本站。
- **嚴格內容安全政策（CSP）**：透過 `public/_headers` 套用於所有回應（包含 Web Worker），不放寬任何外部網域，並停用 PDF 內嵌 JavaScript（不發佈 `pdf.sandbox` 與 `quickjs-eval`）。
- **離線可用**：頁首「準備離線使用」按鈕顯示預估下載大小，快取完成後顯示「可離線使用」；另可打包離線版 ZIP 搭配本機伺服器執行。
- **開源授權合規**：專案採 AGPL-3.0，所有相依套件皆經自動稽核確認屬常見開源授權（完整清單見 [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)）。

---

## 系統需求

- Node.js 22.13+（建議 22 LTS 或 24+）
- npm 10+
- 執行瀏覽器端到端測試需有本機 Chrome 或 Playwright Chromium（`npx playwright install chromium`）

---

## 安裝與開發

```bash
# 1. 安裝固定版本的相依套件（依 package-lock.json）
npm ci

# 2. 同步本機自託管的 PDF.js 元件（Worker、CMaps、WASM、BSD 標準字型）
npm run sync:assets

# 3. 啟動本機開發伺服器
npm run dev
```

---

## 建置與本機預覽（含完整 CSP 標頭）

```bash
# 同步資產、型別檢查並建置至 dist/（會自動產生 dist/offline-manifest.json）
npm run build

# 使用本機伺服器預覽 dist/（讀取並套用 dist/_headers 的完整 CSP）
npm run preview
# 開啟 http://127.0.0.1:4173
```

---

## 打包離線版 ZIP

```bash
npm run build:offline
```

會在 `release/zhimo-pdf-offline.zip` 產生完整離線壓縮檔，內含：
- `site/`：完整靜態網站與離線資產
- `start-server.mjs`（Node.js）與 `start-server.py`（Python 3）：皆會讀取 `site/_headers` 並送出與線上版相同的 CSP 標頭，僅監聽 `127.0.0.1`
- `啟動工具箱.bat`（Windows）與 `start.sh`（macOS / Linux）
- `離線使用說明.txt`

---

## 自動化測試

```bash
# 執行全部測試（單元測試 + 建置稽核 + Playwright 瀏覽器端到端測試）
npm run build
npm test

# 單獨執行單元與稽核測試（字型缺字檢查、合併邏輯、檔案大小 < 25 MiB、CSP、授權）
npm run test:unit

# 單獨執行 Playwright 端到端測試（含網路與 Worker 請求監看、CSP 違規檢查、斷網測試）
npm run test:e2e

# 單獨執行授權合規檢查
npm run verify:licenses
```

測試用範例 PDF 皆由 `tests/fixtures/generate-fixtures.ts` 自動產生（涵蓋繁體中文、多頁、0°/90°/180°/270° 旋轉頁、AES-256 加密檔、損壞檔、偽裝非 PDF 檔與中文檔名）。

---

## 部署至 Cloudflare Pages（透過 GitHub）或 Netlify

### Cloudflare Pages（建議）

1. 將本專案推送至您的 GitHub 儲存庫。
2. 於 Cloudflare Dashboard 建立 Pages 專案並連結該儲存庫。
3. 設定建置參數：
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
   - **Node.js 版本**：於環境變數設定 `NODE_VERSION=22`（或以上）
4. Cloudflare Pages 會自動套用 `dist/_headers` 中的 `Content-Security-Policy` 與安全標頭，且所有單一檔案皆經測試確認小於 Cloudflare Pages 的 25 MiB 上限。

### Netlify

1. 連結 GitHub 儲存庫。
2. 設定：
   - **Build command**：`npm run build`
   - **Publish directory**：`dist`
3. Netlify 同樣會自動套用 `dist/_headers`。

---

## 更新套件方式

本專案在 `package.json` 固定精確版本（不使用 `^` 或 `~`），並透過 `.github/dependabot.yml` 每週自動檢查 npm 與 GitHub Actions 安全更新。

手動更新流程：
1. 檢查目標套件的新版本、變更日誌、安全公告（特別是 `pdfjs-dist`）與授權條款。
2. 更新 `package.json` 的精確版本號並執行 `npm install` 更新 `package-lock.json`。
3. 依序執行完整驗證：
   ```bash
   npm run verify:licenses
   npm run build
   npm test
   ```
4. 確認全部測試通過且無新增非寬鬆授權元件後，同步更新 `THIRD_PARTY_LICENSES.md` 再提交。
