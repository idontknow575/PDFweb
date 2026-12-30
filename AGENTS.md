# 紙墨 PDF — 開發規範（AGENTS.md）

本文件記錄「紙墨 PDF」工具箱的不可違反規則、授權政策、技術架構與各階段驗收條件。所有後續開發與維護皆須遵守。

---

## 1. 目標與語言
- 打造純靜態網頁的 PDF 工具箱，所有處理都在使用者的瀏覽器本機完成，檔案不上傳。
- 沒有廣告、沒有追蹤。介面與錯誤訊息全面採用繁體中文（台灣用語）。
- 原始碼託管於 GitHub，線上版部署於 Cloudflare Pages（亦相容 Netlify）。

---

## 2. 不可違反的規則
1. **零後端、零上傳**：不做後端、API、資料庫。使用者的檔案、檔名、內容、密碼都不能傳到任何地方。
2. **零第三方追蹤**：不加廣告、流量分析、錯誤回報等任何第三方服務。
3. **全面自託管**：程式庫、WASM、字型、OCR 語言檔全部放在本站，執行時不從 CDN 或外部網域載入。
4. **開源授權政策**：
   - 本專案採 **AGPL-3.0** 開源授權（見根目錄 `LICENSE`）。
   - 第三方套件接受所有常見開源授權（MIT、Apache-2.0、BSD、ISC、OFL、MPL-2.0、LGPL、GPL、AGPL），僅禁止專有或不可再散佈的授權，不再為避開 GPL／AGPL／MPL 而繞路。
   - 新增或更新套件皆須通過 `npm run verify:licenses` 檢查並同步更新 `THIRD_PARTY_LICENSES.md`。
5. **版本固定與相依透明**：`package.json` 固定精確版本並提交 `package-lock.json`；新增相依套件須說明理由。
6. **誠實回報**：做不到或只能做一部分時直接說明，不以假功能或略過測試充數。

---

## 3. 技術與元件選型
- **核心架構**：Vite（維持 7.x 穩定運作）+ TypeScript，不引入大型 UI 框架。
- **顯示與轉圖**：`pdfjs-dist`（至少 `6.3.289`，目前固定 `6.5.438`；更新前查最新版與安全公告；不啟用 PDF 內嵌 JavaScript，不發佈 `pdf.sandbox`／`quickjs-eval`；保留完整 `standard_fonts` 含 `LiberationSans-*.ttf` 以確保跨平台字形一致）。
- **頁面操作與加內容**：`@cantoo/pdf-lib` + `@cantoo/fontkit`。
- **ZIP 打包**：`fflate`（MIT，用於多檔拆分結果打包與驗證）。
- **中文字型**：思源黑體（`NotoSansTC-Regular.otf`，OFL-1.1），嵌入後須以自動測試驗證無缺字。
- **階段 3／階段 4／PDF/A 評估原則**：
  - 階段 3 的「加密、解鎖、修復」與「壓縮」、階段 4 的「標記密文」、以及暫緩的「PDF/A」，於對應階段開始前評估是否引入 `qpdf` WASM、**MuPDF.js** 或 **Ghostscript WASM**，挑選效果最穩、實作最簡潔且符合檔案大小上限的方案。
- **OCR（階段 4）**：Tesseract.js，繁中與英文，`workerPath`、`corePath`、`langPath` 皆指向本站，`workerBlobURL` 設為 `false`，語言包優先採用 `tessdata_fast` 以避免過大。
- 套件用法一律以官方文件與實際型別定義為準，不可憑記憶撰寫。

---

## 4. 效能與架構規則（階段 1 起全面遵守）
1. **按需載入（Lazy Load）**：
   - 各工具頁面採動態 `import()` 延遲載入，不拖慢首頁啟動。
   - 字型（`NotoSansTC-Regular.otf`）、WASM 與未來的 OCR 語言包僅在使用者進入對應工具或實際需要時才下載／初始化。
2. **重運算不卡畫面（Web Worker）**：
   - 耗時的 PDF 轉換與處理邏輯優先在 Web Worker（`src/workers/`）中執行，並透過訊息回報進度，確保 UI 與進度列順暢更新。
3. **記憶體釋放**：
   - 切換工具、移除檔案、清空清單或重新處理時，必須確實釋放所有 `URL.createObjectURL`、重設 `<canvas>` 尺寸並銷毀 PDF.js `loadingTask`／文件實例。
4. **元件共用**：
   - 拆分、整理、旋轉、裁剪共用 `src/components/page-thumbnail-grid.ts` 頁面縮圖檢視元件，避免重複實作縮圖渲染邏輯。

---

## 5. 部署、CSP 與離線快取
- **單一檔案大小**：不可超過 Cloudflare Pages 的 **25 MiB** 限制（由建置稽核測試自動把關）。
- **HTTP 安全標頭（`public/_headers`）**：所有檔案（含 Worker）皆套用以下 CSP；未經說明不可放寬，任何情況都不可加入外部網域：
  ```
  /*
    Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  ```
- **離線快取**：
  - 使用 Service Worker（`public/sw.js`）與建置時產生的 `offline-manifest.json`。
  - 「準備離線使用」按鈕旁或提示中顯示**預估快取大小**；未來引入大型 WASM／OCR 資產時，拆分為「基礎離線」與「含 OCR 完整離線」，避免使用者在無預期下下載過大檔案。
  - 提供離線版 ZIP（`npm run build:offline`），附本機伺服器腳本與說明，且本機伺服器送出相同 CSP。

---

## 6. 開發階段與完成條件
每個階段完成後必須停下來回報（做了什麼、沒做什麼、已知限制、親自驗證方式），等待確認後再進行下一階段：

- **階段 0（已完成）**：專案骨架、首頁、共用上傳與下載元件、CSP、離線快取、測試環境、「合併 PDF」、隱私與驗證頁面。
- **階段 1（已完成）**：頁面操作 — 拆分、整理、旋轉、裁剪、頁碼、浮水印。
- **階段 2（已完成）**：轉換與填寫 — JPG/PNG 轉 PDF、PDF 轉 JPG、簽名、表單填寫、掃描為 PDF。
- **階段 3（已完成）**：檔案處理 — 加密（AES-256）、解鎖、修復、壓縮（採用 `@neslinesli93/qpdf-wasm@0.3.1` 自託管 WASM）。
- **階段 4A（已完成）**：進階功能（不含 OCR）— PDF 轉 Markdown、比較 PDF、編輯 PDF、標記密文（真・去識別化 200 DPI 影像重建與中繼資料清除）。
- **階段 4B（已完成）**：OCR 文字辨識（`tesseract.js@7.0.0` + `tessdata_fast` 繁中／英文全自託管、`workerBlobURL: false`，並拆分為基礎離線與選用 OCR 語言包快取）。
- **階段 5A（已完成）**：既有工具進階升級 — 指定目標大小壓縮、標記密文個資自動偵測建議（含台灣身分證檢查碼與手機格式）、全站共用民國年／西元年日期格式（浮水印、頁碼、簽名）。
- **階段 5B（已完成）**：生活辦件 — 證件影本（A4 標準比例＋用途浮水印＋預設扁平化防拆）、送件包整理（PDF／圖片混放排序旋轉＋統一 A4＋選用指定大小壓縮）、省紙排版（2 合 1 / 4 合 1 等比拼版）。
- **暫緩**：PDF/A（需評估並確認通過驗證後才可標示為 PDF/A）。

### 每個功能的驗收條件
- 自動產生範例 PDF（含繁中、多頁、旋轉頁、加密檔、損壞檔）並通過自動測試。
- 輸出檔可重新開啟且內容、頁序、旋轉／裁剪／字型符合預期。
- 監看所有網路請求（含 Worker）：零外部網域、零資料上傳、零 CSP 違規。
- 快取完成後在斷網狀態下仍可正常執行。

### 須先詢問使用者的事項
- 部署上線、建立或推送到公開儲存庫、任何需違反上述規則的做法。
