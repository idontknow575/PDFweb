# Edit PDF 全站文案總覽與校稿表（UI_COPY_REVIEW.md）

本文件對應集中文案設定檔 [src/content/ui-copy.ts](src/content/ui-copy.ts)，依頁面與功能分組列出全站介面文字。
在 VS Code 中點擊各列「對應鍵名」連結即可直接跳至該行修改文字（無需更動任何程式邏輯）。

---

## 0. 網站名稱與外部連結常數

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| 網站品牌名稱（頁首／標題／首頁／頁尾） | [`BRAND_NAME`](src/content/ui-copy.ts#L9) | Edit PDF |
| 作者部落格網址 | [`SITE_LINKS.authorBlog`](src/content/ui-copy.ts#L14) | https://vellumchor.com/ |
| GitHub 儲存庫網址（佔位，待開源後替換） | [`SITE_LINKS.githubRepo`](src/content/ui-copy.ts#L16) | https://github.com/YOUR_USERNAME/edit-pdf |

## 1. 品牌與頁尾（brand）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| name | [`UI_COPY.brand.name`](src/content/ui-copy.ts#L24) | Edit PDF |
| tagline | [`UI_COPY.brand.tagline`](src/content/ui-copy.ts#L25) | 可離線編輯喔!!! |
| homePageTitle | [`UI_COPY.brand.homePageTitle`](src/content/ui-copy.ts#L26) | Edit PDF — 可離線編輯PDF |
| routeTitle | [`UI_COPY.brand.routeTitle`](src/content/ui-copy.ts#L27) | （動態模板）`(pageName ) => `${pageName} — ${BRAND_NAME}`` |
| footerCopy | [`UI_COPY.brand.footerCopy`](src/content/ui-copy.ts#L28) | Edit PDF（AGPL-3.0）· 所有處理均在本地網頁完成，檔案不會上傳、無廣告、無追蹤。 |
| footerPrivacyLink | [`UI_COPY.brand.footerPrivacyLink`](src/content/ui-copy.ts#L29) | 隱私與本地驗證 |

## 2. 頁首導覽列與離線狀態列（header）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| navAriaLabel | [`UI_COPY.header.navAriaLabel`](src/content/ui-copy.ts#L36) | 主導覽 |
| navAllTools | [`UI_COPY.header.navAllTools`](src/content/ui-copy.ts#L37) | 全部工具 |
| navPrivacy | [`UI_COPY.header.navPrivacy`](src/content/ui-copy.ts#L38) | 隱私與驗證 |
| offlineHint | [`UI_COPY.header.offlineHint`](src/content/ui-copy.ts#L39) | 存於瀏覽器快取（不會下載，清除資料要重下載） |
| updateBannerText | [`UI_COPY.header.updateBannerText`](src/content/ui-copy.ts#L40) | 有新版離線元件待更新，舊快取已清除。請點選更新以維持功能。 |
| updateBannerBtn | [`UI_COPY.header.updateBannerBtn`](src/content/ui-copy.ts#L41) | 立即更新離線元件 |
| offlineNetworkNotice | [`UI_COPY.header.offlineNetworkNotice`](src/content/ui-copy.ts#L42) | 目前為離線狀態 — 您仍可繼續使用本機 PDF 編輯工具。 |
| offlineUnsupported | [`UI_COPY.header.offlineUnsupported`](src/content/ui-copy.ts#L43) | 不支援離線快取 |
| offlineReady | [`UI_COPY.header.offlineReady`](src/content/ui-copy.ts#L44) | 可離線使用 |
| offlineConfirmed | [`UI_COPY.header.offlineConfirmed`](src/content/ui-copy.ts#L45) | 已確認 |
| offlinePrepare | [`UI_COPY.header.offlinePrepare`](src/content/ui-copy.ts#L46) | 準備離線使用 |
| offlineUpdate | [`UI_COPY.header.offlineUpdate`](src/content/ui-copy.ts#L47) | 更新離線元件 |
| offlineRetry | [`UI_COPY.header.offlineRetry`](src/content/ui-copy.ts#L48) | 重試離線準備 |
| offlinePreparing | [`UI_COPY.header.offlinePreparing`](src/content/ui-copy.ts#L49) | （動態模板）`(pct ) => `準備離線中 ${pct}%`` |
| offlineReadyTitle | [`UI_COPY.header.offlineReadyTitle`](src/content/ui-copy.ts#L50) | （動態模板）`(sizeText ) => sizeText ? `已快取基礎離線元件（約 ${sizeText}）` : '已下載基礎離線元件'` |
| ocrReady | [`UI_COPY.header.ocrReady`](src/content/ui-copy.ts#L52) | OCR 已離線 |
| ocrReadyTitle | [`UI_COPY.header.ocrReadyTitle`](src/content/ui-copy.ts#L53) | （動態模板）`(sizeText ) => `已快取本機 OCR 引擎與繁中／英文語言包（約 ${sizeText}）`` |
| ocrDownloading | [`UI_COPY.header.ocrDownloading`](src/content/ui-copy.ts#L54) | （動態模板）`(pct ) => `OCR 下載中 ${pct}%`` |
| ocrAddBtn | [`UI_COPY.header.ocrAddBtn`](src/content/ui-copy.ts#L55) | （動態模板）`(sizeText ) => `+ OCR 語言包（約 ${sizeText}）`` |
| ocrAddTitle | [`UI_COPY.header.ocrAddTitle`](src/content/ui-copy.ts#L56) | 額外下載 OCR 繁中／英文語言包供斷網辨識文字使用 |
| routeLoading | [`UI_COPY.header.routeLoading`](src/content/ui-copy.ts#L57) | 正在載入工具模組... |
| routeLoadError | [`UI_COPY.header.routeLoadError`](src/content/ui-copy.ts#L58) | 無法載入此工具模組。若您目前處於斷網狀態，請先連線並點選「準備離線使用」。 |

## 3. 首頁（主視覺、五大分類、工具卡片、部落格與 GitHub 卡片）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| eyebrow | [`UI_COPY.home.eyebrow`](src/content/ui-copy.ts#L65) | 純網頁、本地處理 · 檔案不上傳 · 無廣告與追蹤 |
| title | [`UI_COPY.home.title`](src/content/ui-copy.ts#L66) | 把 PDF 處理留在本地完成! |
| lead | [`UI_COPY.home.lead`](src/content/ui-copy.ts#L67) | Edit PDF 是一套完全在本地網頁執行的靜態PDF編輯工具。所有程式庫、字型與離線元件皆放置於本站，不連線外部網域，斷網後也能安心使用。 |
| privacyCta | [`UI_COPY.home.privacyCta`](src/content/ui-copy.ts#L68) | 查看隱私與斷網驗證步驟 |
| cardCta | [`UI_COPY.home.cardCta`](src/content/ui-copy.ts#L69) | 開始使用 → |
| categories / pages / name | [`UI_COPY.home.categories.pages.name`](src/content/ui-copy.ts#L74) | 頁面操作 |
| categories / pages / subtitle | [`UI_COPY.home.categories.pages.subtitle`](src/content/ui-copy.ts#L75) | 合併、拆分、重新排列與頁面外觀調整 |
| categories / convert / name | [`UI_COPY.home.categories.convert.name`](src/content/ui-copy.ts#L78) | 轉換與填寫 |
| categories / convert / subtitle | [`UI_COPY.home.categories.convert.subtitle`](src/content/ui-copy.ts#L79) | 圖片與 PDF 互轉、手寫簽名、表單與相機掃描 |
| categories / life / name | [`UI_COPY.home.categories.life.name`](src/content/ui-copy.ts#L82) | 生活辦件 |
| categories / life / subtitle | [`UI_COPY.home.categories.life.subtitle`](src/content/ui-copy.ts#L83) | 證件影本加註浮水印、送件包混合整理與省紙列印拼版 |
| categories / file / name | [`UI_COPY.home.categories.file.name`](src/content/ui-copy.ts#L86) | 檔案處理 |
| categories / file / subtitle | [`UI_COPY.home.categories.file.subtitle`](src/content/ui-copy.ts#L87) | 保護密碼、解鎖、修復與檔案瘦身 |
| categories / advanced / name | [`UI_COPY.home.categories.advanced.name`](src/content/ui-copy.ts#L90) | 進階功能 |
| categories / advanced / subtitle | [`UI_COPY.home.categories.advanced.subtitle`](src/content/ui-copy.ts#L91) | 標註編輯、安全密文、比對差異與文字辨識 |
| toolCards / merge / name | [`UI_COPY.home.toolCards.merge.name`](src/content/ui-copy.ts#L98) | 合併 PDF |
| toolCards / merge / description | [`UI_COPY.home.toolCards.merge.description`](src/content/ui-copy.ts#L99) | 將多份 PDF 依您指定的順序合併成單一檔案，保留原始頁面大小與旋轉方向。 |
| toolCards / split / name | [`UI_COPY.home.toolCards.split.name`](src/content/ui-copy.ts#L102) | 拆分 PDF |
| toolCards / split / description | [`UI_COPY.home.toolCards.split.description`](src/content/ui-copy.ts#L103) | 依頁碼範圍拆成多份檔案，多份結果自動打包為 ZIP 下載。 |
| toolCards / organize / name | [`UI_COPY.home.toolCards.organize.name`](src/content/ui-copy.ts#L106) | 整理頁面 |
| toolCards / organize / description | [`UI_COPY.home.toolCards.organize.description`](src/content/ui-copy.ts#L107) | 透過縮圖拖曳排序、刪除多餘頁面，或插入其他檔案的頁面。 |
| toolCards / rotate / name | [`UI_COPY.home.toolCards.rotate.name`](src/content/ui-copy.ts#L110) | 旋轉頁面 |
| toolCards / rotate / description | [`UI_COPY.home.toolCards.rotate.description`](src/content/ui-copy.ts#L111) | 單頁或整份文件順時針／逆時針旋轉校正。 |
| toolCards / crop / name | [`UI_COPY.home.toolCards.crop.name`](src/content/ui-copy.ts#L114) | 裁剪頁面 |
| toolCards / crop / description | [`UI_COPY.home.toolCards.crop.description`](src/content/ui-copy.ts#L115) | 調整頁面可見邊界（僅隱藏邊界外畫面，原始內容仍在檔案裡）。 |
| toolCards / page-numbers / name | [`UI_COPY.home.toolCards.page-numbers.name`](src/content/ui-copy.ts#L118) | 加上頁碼 |
| toolCards / page-numbers / description | [`UI_COPY.home.toolCards.page-numbers.description`](src/content/ui-copy.ts#L119) | 自訂頁碼位置、繁體中文或數字格式與起始頁號。 |
| toolCards / watermark / name | [`UI_COPY.home.toolCards.watermark.name`](src/content/ui-copy.ts#L122) | 加上浮水印 |
| toolCards / watermark / description | [`UI_COPY.home.toolCards.watermark.description`](src/content/ui-copy.ts#L123) | 疊加文字或圖片浮水印，可調透明度與傾斜角度。 |
| toolCards / images-to-pdf / name | [`UI_COPY.home.toolCards.images-to-pdf.name`](src/content/ui-copy.ts#L126) | 圖片轉 PDF |
| toolCards / images-to-pdf / description | [`UI_COPY.home.toolCards.images-to-pdf.description`](src/content/ui-copy.ts#L127) | 將多張 JPG／PNG／WebP 排序、校正方向並設定紙張大小與邊距，組合成 PDF。 |
| toolCards / pdf-to-jpg / name | [`UI_COPY.home.toolCards.pdf-to-jpg.name`](src/content/ui-copy.ts#L130) | PDF 轉 JPG |
| toolCards / pdf-to-jpg / description | [`UI_COPY.home.toolCards.pdf-to-jpg.description`](src/content/ui-copy.ts#L131) | 將頁面轉為 JPG 圖片，可選 96／150／300 DPI 與品質，多頁自動打包 ZIP。 |
| toolCards / sign / name | [`UI_COPY.home.toolCards.sign.name`](src/content/ui-copy.ts#L134) | 手寫簽名 |
| toolCards / sign / description | [`UI_COPY.home.toolCards.sign.description`](src/content/ui-copy.ts#L135) | 手寫或上傳圖片（可白底去背）拖曳放置於頁面（非數位憑證簽章）。 |
| toolCards / fill-form / name | [`UI_COPY.home.toolCards.fill-form.name`](src/content/ui-copy.ts#L138) | 填寫表單 |
| toolCards / fill-form / description | [`UI_COPY.home.toolCards.fill-form.description`](src/content/ui-copy.ts#L139) | 填寫 PDF 既有欄位（支援繁體中文），並可選擇固定為不可編輯。 |
| toolCards / scan / name | [`UI_COPY.home.toolCards.scan.name`](src/content/ui-copy.ts#L142) | 掃描為 PDF |
| toolCards / scan / description | [`UI_COPY.home.toolCards.scan.description`](src/content/ui-copy.ts#L143) | 使用本機相機連續拍照（原圖／黑白）或選取照片匯出為 PDF。 |
| toolCards / id-copy / name | [`UI_COPY.home.toolCards.id-copy.name`](src/content/ui-copy.ts#L146) | 證件影本 |
| toolCards / id-copy / description | [`UI_COPY.home.toolCards.id-copy.description`](src/content/ui-copy.ts#L147) | 正反面證件依標準比例排於 A4，加註用途浮水印並預設轉圖防拆。 |
| toolCards / packet / name | [`UI_COPY.home.toolCards.packet.name`](src/content/ui-copy.ts#L150) | 送件包整理 |
| toolCards / packet / description | [`UI_COPY.home.toolCards.packet.description`](src/content/ui-copy.ts#L151) | 混放 PDF 與圖片排序、旋轉並統一 A4，可選壓縮至指定大小。 |
| toolCards / nup / name | [`UI_COPY.home.toolCards.nup.name`](src/content/ui-copy.ts#L154) | 省紙排版 |
| toolCards / nup / description | [`UI_COPY.home.toolCards.nup.description`](src/content/ui-copy.ts#L155) | 將多頁 PDF 以 2 合 1 或 4 合 1 等比拼版至 A4／Letter。 |
| toolCards / protect / name | [`UI_COPY.home.toolCards.protect.name`](src/content/ui-copy.ts#L158) | 加密保護 |
| toolCards / protect / description | [`UI_COPY.home.toolCards.protect.description`](src/content/ui-copy.ts#L159) | 使用 QPDF（AES-256）在瀏覽器本機為 PDF 設定開啟密碼與權限。 |
| toolCards / unlock / name | [`UI_COPY.home.toolCards.unlock.name`](src/content/ui-copy.ts#L162) | 解除密碼 |
| toolCards / unlock / description | [`UI_COPY.home.toolCards.unlock.description`](src/content/ui-copy.ts#L163) | 輸入已知密碼後移除文件加密保護（不做密碼破解）。 |
| toolCards / repair / name | [`UI_COPY.home.toolCards.repair.name`](src/content/ui-copy.ts#L166) | 修復 PDF |
| toolCards / repair / description | [`UI_COPY.home.toolCards.repair.description`](src/content/ui-copy.ts#L167) | 透過 QPDF 嘗試重建受損的交叉參照表與頁面結構，無法修復會直接說明。 |
| toolCards / compress / name | [`UI_COPY.home.toolCards.compress.name`](src/content/ui-copy.ts#L170) | 壓縮檔案 |
| toolCards / compress / description | [`UI_COPY.home.toolCards.compress.description`](src/content/ui-copy.ts#L171) | 提供普通／強力壓縮並顯示前後大小；未變小保留原檔，預設不將整頁轉圖。 |
| toolCards / edit / name | [`UI_COPY.home.toolCards.edit.name`](src/content/ui-copy.ts#L174) | 編輯 PDF |
| toolCards / edit / description | [`UI_COPY.home.toolCards.edit.description`](src/content/ui-copy.ts#L175) | 在頁面上疊加繁體中文文字、圖片、圖形與螢光標記（不修改原有文字）。 |
| toolCards / redact / name | [`UI_COPY.home.toolCards.redact.name`](src/content/ui-copy.ts#L178) | 標記密文 |
| toolCards / redact / description | [`UI_COPY.home.toolCards.redact.description`](src/content/ui-copy.ts#L179) | 將標記頁以 200 DPI 轉為影像重建全新 PDF，並清除中繼資料、附件、書籤與註解。 |
| toolCards / compare / name | [`UI_COPY.home.toolCards.compare.name`](src/content/ui-copy.ts#L182) | 比較 PDF |
| toolCards / compare / description | [`UI_COPY.home.toolCards.compare.description`](src/content/ui-copy.ts#L183) | 同時比對原版與修改版 PDF 的文字異動與畫面像素差異，標示頁數增減。 |
| toolCards / to-markdown / name | [`UI_COPY.home.toolCards.to-markdown.name`](src/content/ui-copy.ts#L186) | PDF 轉 Markdown |
| toolCards / to-markdown / description | [`UI_COPY.home.toolCards.to-markdown.description`](src/content/ui-copy.ts#L187) | 依字級與行距抽取標題、清單與簡易對齊表格，支援預覽、複製與下載 .md。 |
| toolCards / ocr / name | [`UI_COPY.home.toolCards.ocr.name`](src/content/ui-copy.ts#L190) | OCR 文字辨識 |
| toolCards / ocr / description | [`UI_COPY.home.toolCards.ocr.description`](src/content/ui-copy.ts#L191) | 本機辨識掃描檔的繁體中文與英文，輸出雙層可搜尋 PDF 與純文字。 |
| externalCards / authorBlog / title | [`UI_COPY.home.externalCards.authorBlog.title`](src/content/ui-copy.ts#L198) | Ykkm's Blog |
| externalCards / authorBlog / description | [`UI_COPY.home.externalCards.authorBlog.description`](src/content/ui-copy.ts#L199) | 作者部落格，分享工程筆記、閱讀紀錄與其他作品。 |
| externalCards / authorBlog / cta | [`UI_COPY.home.externalCards.authorBlog.cta`](src/content/ui-copy.ts#L200) | 前往閱讀 ↗ |
| externalCards / authorBlog / url | [`UI_COPY.home.externalCards.authorBlog.url`](src/content/ui-copy.ts#L201) | https://vellumchor.com/ |
| externalCards / github / title | [`UI_COPY.home.externalCards.github.title`](src/content/ui-copy.ts#L204) | GitHub |
| externalCards / github / description | [`UI_COPY.home.externalCards.github.description`](src/content/ui-copy.ts#L205) | 開源原始碼（AGPL-3.0），歡迎檢視程式或回報問題。 |
| externalCards / github / cta | [`UI_COPY.home.externalCards.github.cta`](src/content/ui-copy.ts#L206) | 前往檢視 ↗ |
| externalCards / github / url | [`UI_COPY.home.externalCards.github.url`](src/content/ui-copy.ts#L207) | https://github.com/YOUR_USERNAME/edit-pdf |

## 4. 隱私與驗證頁（#/privacy）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.privacy.title`](src/content/ui-copy.ts#L216) | 隱私與驗證 |
| lead | [`UI_COPY.privacy.lead`](src/content/ui-copy.ts#L217) | 所有 PDF 處理皆在瀏覽器本機完成，檔案不上傳、無後端伺服器，也無廣告與追蹤。 |
| stepsTitle | [`UI_COPY.privacy.stepsTitle`](src/content/ui-copy.ts#L218) | 3 步驟親自斷網驗證 |
| steps | [`UI_COPY.privacy.steps`](src/content/ui-copy.ts#L219) | 點選下方或頁首「準備離線使用」，等待顯示「可離線使用」。 / 關閉網路，或在開發者工具 Network 勾選 Offline。 / 按 F5 重新整理，以任意工具處理一份 PDF；斷網仍能完成下載，即代表全程本機運算。 |
| clearCacheBtn | [`UI_COPY.privacy.clearCacheBtn`](src/content/ui-copy.ts#L224) | 清除離線快取 |
| cacheNote | [`UI_COPY.privacy.cacheNote`](src/content/ui-copy.ts#L225) | 離線套件存於瀏覽器快取，不會存到「下載」資料夾；清除瀏覽器資料後需重新準備。 |
| unsupportedBtn | [`UI_COPY.privacy.unsupportedBtn`](src/content/ui-copy.ts#L226) | 此瀏覽器不支援離線快取 |
| unsupportedMeta | [`UI_COPY.privacy.unsupportedMeta`](src/content/ui-copy.ts#L227) | 您仍可使用離線版 ZIP 在本機伺服器執行。 |
| ocrReadyBtn | [`UI_COPY.privacy.ocrReadyBtn`](src/content/ui-copy.ts#L228) | OCR 語言包已離線 |
| ocrAddBtn | [`UI_COPY.privacy.ocrAddBtn`](src/content/ui-copy.ts#L229) | （動態模板）`(sizeText ) => `額外下載 OCR 語言包（約 ${sizeText}）`` |
| ocrDownloadingBtn | [`UI_COPY.privacy.ocrDownloadingBtn`](src/content/ui-copy.ts#L230) | （動態模板）`(done , total ) => `下載 OCR 語言包中（${done}/${total}）`` |
| coreDownloadingBtn | [`UI_COPY.privacy.coreDownloadingBtn`](src/content/ui-copy.ts#L232) | （動態模板）`(done , total ) => `下載離線套件中（${done}/${total}）`` |
| metaFetchingManifest | [`UI_COPY.privacy.metaFetchingManifest`](src/content/ui-copy.ts#L234) | 正在取得離線資源清單... |
| metaReadyBoth | [`UI_COPY.privacy.metaReadyBoth`](src/content/ui-copy.ts#L235) | 基礎與 OCR 離線套件皆已就緒。 |
| metaReadyCore | [`UI_COPY.privacy.metaReadyCore`](src/content/ui-copy.ts#L236) | 基礎離線套件已就緒。 |
| metaUpdateAvailable | [`UI_COPY.privacy.metaUpdateAvailable`](src/content/ui-copy.ts#L237) | 有新版離線套件待更新，請點選按鈕更新快取。 |
| metaNotCached | [`UI_COPY.privacy.metaNotCached`](src/content/ui-copy.ts#L238) | （動態模板）`(sizeHint ) => `尚未下載離線套件${sizeHint}。`` |
| metaError | [`UI_COPY.privacy.metaError`](src/content/ui-copy.ts#L239) | （動態模板）`(err ) => `離線快取發生錯誤：${err}`` |
| advancedSummary | [`UI_COPY.privacy.advancedSummary`](src/content/ui-copy.ts#L240) | 進階驗證：查看 F12 網路紀錄與 CSP 安全標頭 |
| networkHeading | [`UI_COPY.privacy.networkHeading`](src/content/ui-copy.ts#L241) | 檢查開發者工具的網路紀錄 |
| networkSteps | [`UI_COPY.privacy.networkSteps`](src/content/ui-copy.ts#L242) | 按 F12（macOS：Option + Command + I）開啟開發者工具，切至「Network」。 / 勾選「Preserve log」、選「All」並清空紀錄。 / 執行任意 PDF 工具後，應僅有同網域靜態資源或零請求，無 POST／PUT 上傳或外部連線。 |
| cspHeading | [`UI_COPY.privacy.cspHeading`](src/content/ui-copy.ts#L247) | 檢視 Content-Security-Policy 安全標頭 |
| cspIntro | [`UI_COPY.privacy.cspIntro`](src/content/ui-copy.ts#L248) | 在 Network 分頁點選任一本站檔案，於 Response Headers 可確認套用的嚴格政策： |
| storageSummary | [`UI_COPY.privacy.storageSummary`](src/content/ui-copy.ts#L250) | 了解離線與儲存機制 |
| storageItems | [`UI_COPY.privacy.storageItems`](src/content/ui-copy.ts#L251) | 1. **檔案位置**：上傳的 PDF、密碼與編輯內容僅暫存於分頁記憶體，關閉分頁即清除，不寫入硬碟。<br>2. **離線套件為何保留**：主動下載後，程式、字型與引擎會存於瀏覽器快取區，供斷網重開使用，不會存進「下載」資料夾。<br>3. **何時清除**：可隨時點選本頁「清除離線快取」移除；無痕模式關閉、空間不足或 Safari 逾 7 天未造訪時亦會自動清除。 |

## 5. 共用元件（按鈕、上傳區、下載面板、進度與警告）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| backHome | [`UI_COPY.common.backHome`](src/content/ui-copy.ts#L271) | 返回工具首頁 |
| changeFile | [`UI_COPY.common.changeFile`](src/content/ui-copy.ts#L272) | 更換檔案 |
| clearList | [`UI_COPY.common.clearList`](src/content/ui-copy.ts#L273) | 清空清單 |
| prevPage | [`UI_COPY.common.prevPage`](src/content/ui-copy.ts#L274) | 上一頁 |
| nextPage | [`UI_COPY.common.nextPage`](src/content/ui-copy.ts#L275) | 下一頁 |
| showPassword | [`UI_COPY.common.showPassword`](src/content/ui-copy.ts#L276) | 顯示 |
| hidePassword | [`UI_COPY.common.hidePassword`](src/content/ui-copy.ts#L277) | 隱藏 |
| progressPreparing | [`UI_COPY.common.progressPreparing`](src/content/ui-copy.ts#L278) | 準備中... |
| progressWorking | [`UI_COPY.common.progressWorking`](src/content/ui-copy.ts#L279) | 處理中... |
| defaultSteps | [`UI_COPY.common.defaultSteps`](src/content/ui-copy.ts#L280) | 1. 選擇檔案 / 2. 預覽與設定 / 3. 執行處理 / 4. 下載檔案 |
| alertSuggestionPrefix | [`UI_COPY.common.alertSuggestionPrefix`](src/content/ui-copy.ts#L286) | 建議做法： |
| alertDismissAria | [`UI_COPY.common.alertDismissAria`](src/content/ui-copy.ts#L287) | 關閉訊息 |
| dropzone / ariaLabel | [`UI_COPY.common.dropzone.ariaLabel`](src/content/ui-copy.ts#L289) | 選擇或拖曳 PDF 檔案 |
| dropzone / title | [`UI_COPY.common.dropzone.title`](src/content/ui-copy.ts#L290) | 拖曳 PDF 檔案到這裡，或點選下方按鈕 |
| dropzone / subtitle | [`UI_COPY.common.dropzone.subtitle`](src/content/ui-copy.ts#L291) | 僅於瀏覽器本機處理，不上傳伺服器 |
| dropzone / buttonText | [`UI_COPY.common.dropzone.buttonText`](src/content/ui-copy.ts#L292) | 選擇 PDF 檔案 |
| downloadPanel / badge | [`UI_COPY.common.downloadPanel.badge`](src/content/ui-copy.ts#L295) | 處理完成 |
| downloadPanel / titlePdf | [`UI_COPY.common.downloadPanel.titlePdf`](src/content/ui-copy.ts#L296) | PDF 已在本機完成 |
| downloadPanel / titleZip | [`UI_COPY.common.downloadPanel.titleZip`](src/content/ui-copy.ts#L297) | ZIP 壓縮檔已在本機完成 |
| downloadPanel / titleJpg | [`UI_COPY.common.downloadPanel.titleJpg`](src/content/ui-copy.ts#L298) | JPG 圖片已在本機完成 |
| downloadPanel / filenameLabel | [`UI_COPY.common.downloadPanel.filenameLabel`](src/content/ui-copy.ts#L299) | 下載檔名（可修改，支援中文） |
| downloadPanel / downloadPdfBtn | [`UI_COPY.common.downloadPanel.downloadPdfBtn`](src/content/ui-copy.ts#L300) | 下載 PDF |
| downloadPanel / downloadZipBtn | [`UI_COPY.common.downloadPanel.downloadZipBtn`](src/content/ui-copy.ts#L301) | 下載 ZIP 壓縮檔 |
| downloadPanel / downloadJpgBtn | [`UI_COPY.common.downloadPanel.downloadJpgBtn`](src/content/ui-copy.ts#L302) | 下載 JPG 圖片 |
| downloadPanel / resetBtn | [`UI_COPY.common.downloadPanel.resetBtn`](src/content/ui-copy.ts#L303) | 繼續處理其他檔案 |
| downloadPanel / singleImgPreviewLabel | [`UI_COPY.common.downloadPanel.singleImgPreviewLabel`](src/content/ui-copy.ts#L304) | 輸出圖片預覽 |
| downloadPanel / singleImgPreviewAlt | [`UI_COPY.common.downloadPanel.singleImgPreviewAlt`](src/content/ui-copy.ts#L305) | 轉換後的 JPG 預覽 |

## 6. 共用白話錯誤訊息（errors）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| defaultFileLabel | [`UI_COPY.errors.defaultFileLabel`](src/content/ui-copy.ts#L313) | 這個檔案 |
| encrypted / title | [`UI_COPY.errors.encrypted.title`](src/content/ui-copy.ts#L315) | 檔案已加密保護 |
| encrypted / message | [`UI_COPY.errors.encrypted.message`](src/content/ui-copy.ts#L316) | （動態模板）`(label ) => `${label}設有開啟密碼或加密保護，目前無法直接處理。`` |
| encrypted / suggestion | [`UI_COPY.errors.encrypted.suggestion`](src/content/ui-copy.ts#L317) | 請先使用本工具的「解除密碼」移除密碼保護，再重新加入。 |
| memoryLimit / title | [`UI_COPY.errors.memoryLimit.title`](src/content/ui-copy.ts#L320) | 瀏覽器記憶體不足 |
| memoryLimit / message | [`UI_COPY.errors.memoryLimit.message`](src/content/ui-copy.ts#L321) | （動態模板）`(label ) => `處理${label}時超出瀏覽器可用記憶體上限。`` |
| memoryLimit / suggestion | [`UI_COPY.errors.memoryLimit.suggestion`](src/content/ui-copy.ts#L322) | 請先關閉其他佔用記憶體的分頁，或分批處理後再合併。 |
| corrupted / title | [`UI_COPY.errors.corrupted.title`](src/content/ui-copy.ts#L325) | PDF 檔案已損壞或格式異常 |
| corrupted / message | [`UI_COPY.errors.corrupted.message`](src/content/ui-copy.ts#L326) | （動態模板）`(label ) => `${label}內部結構不完整或已損毀，無法正常讀取頁面。`` |
| corrupted / suggestion | [`UI_COPY.errors.corrupted.suggestion`](src/content/ui-copy.ts#L327) | 請確認能否用 PDF 閱讀器開啟，或先使用「修復 PDF」重建結構。 |
| notAPdf / title | [`UI_COPY.errors.notAPdf.title`](src/content/ui-copy.ts#L330) | 這不是有效的 PDF 檔案 |
| notAPdf / message | [`UI_COPY.errors.notAPdf.message`](src/content/ui-copy.ts#L331) | （動態模板）`(fileName ) => `「${fileName}」的內容開頭不是 PDF 格式。`` |
| notAPdf / suggestion | [`UI_COPY.errors.notAPdf.suggestion`](src/content/ui-copy.ts#L332) | 請選擇正確的 PDF 檔案。 |
| unknown / title | [`UI_COPY.errors.unknown.title`](src/content/ui-copy.ts#L335) | 無法處理此檔案 |
| unknown / message | [`UI_COPY.errors.unknown.message`](src/content/ui-copy.ts#L336) | （動態模板）`(label ) => `讀取${label}時發生未預期的錯誤。`` |
| unknown / suggestion | [`UI_COPY.errors.unknown.suggestion`](src/content/ui-copy.ts#L337) | 請確認檔案未損毀且未受保護，或重新選檔再試。 |
| largeFileWarningTitle | [`UI_COPY.errors.largeFileWarningTitle`](src/content/ui-copy.ts#L339) | 檔案體積較大 |
| largeTotalWarningTitle | [`UI_COPY.errors.largeTotalWarningTitle`](src/content/ui-copy.ts#L340) | 總檔案大小較大 |

## 7. 各工具頁面文案（tools）

### 合併 PDF（#/merge）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.merge.title`](src/content/ui-copy.ts#L349) | 合併 PDF |
| description | [`UI_COPY.tools.merge.description`](src/content/ui-copy.ts#L350) | 將多份 PDF 調整順序後合併為單一檔案，保留原始版面與旋轉角度，全程本機完成。 |
| steps | [`UI_COPY.tools.merge.steps`](src/content/ui-copy.ts#L352) | 1. 選擇檔案 / 2. 預覽與排序 / 3. 執行合併 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.merge.dropzone.title`](src/content/ui-copy.ts#L359) | 拖曳多份 PDF 到這裡，或點選按鈕選擇 |
| dropzone / subtitle | [`UI_COPY.tools.merge.dropzone.subtitle`](src/content/ui-copy.ts#L360) | 可多選或分次追加；支援中文檔名與已旋轉頁面 |
| dropzone / buttonText | [`UI_COPY.tools.merge.dropzone.buttonText`](src/content/ui-copy.ts#L361) | 選擇 PDF 檔案 |
| addMoreBtn | [`UI_COPY.tools.merge.addMoreBtn`](src/content/ui-copy.ts#L363) | ＋ 加入更多檔案 |
| outputNameLabel | [`UI_COPY.tools.merge.outputNameLabel`](src/content/ui-copy.ts#L364) | 輸出檔名（支援中文） |
| outputNamePlaceholder | [`UI_COPY.tools.merge.outputNamePlaceholder`](src/content/ui-copy.ts#L365) | 例如：合約與附件_合併.pdf |
| runBtn | [`UI_COPY.tools.merge.runBtn`](src/content/ui-copy.ts#L366) | 開始合併 PDF |
| needMoreHint | [`UI_COPY.tools.merge.needMoreHint`](src/content/ui-copy.ts#L367) | 請再加入至少 1 個 PDF 才能合併。 |
| reorderHint | [`UI_COPY.tools.merge.reorderHint`](src/content/ui-copy.ts#L368) | 可拖曳項目或用上下箭頭調整順序。 |

### 拆分 PDF（#/split）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.split.title`](src/content/ui-copy.ts#L372) | 拆分 PDF |
| description | [`UI_COPY.tools.split.description`](src/content/ui-copy.ts#L373) | 依頁碼範圍拆分 PDF，多份結果自動打包為 ZIP。 |
| steps | [`UI_COPY.tools.split.steps`](src/content/ui-copy.ts#L374) | 1. 選擇檔案 / 2. 設定拆分範圍 / 3. 執行拆分 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.split.dropzone.title`](src/content/ui-copy.ts#L381) | 拖曳一份 PDF 到這裡，或點選按鈕選擇 |
| dropzone / subtitle | [`UI_COPY.tools.split.dropzone.subtitle`](src/content/ui-copy.ts#L382) | 支援自訂頁碼範圍、每頁獨立拆分或固定頁數切分 |
| dropzone / buttonText | [`UI_COPY.tools.split.dropzone.buttonText`](src/content/ui-copy.ts#L383) | 選擇 PDF 檔案 |
| modeRanges | [`UI_COPY.tools.split.modeRanges`](src/content/ui-copy.ts#L385) | 依頁碼範圍 |
| modeEveryPage | [`UI_COPY.tools.split.modeEveryPage`](src/content/ui-copy.ts#L386) | 每頁拆成一檔 |
| modeEveryN | [`UI_COPY.tools.split.modeEveryN`](src/content/ui-copy.ts#L387) | 每 N 頁拆成一檔 |
| rangeLabel | [`UI_COPY.tools.split.rangeLabel`](src/content/ui-copy.ts#L388) | 頁碼範圍（以逗號或換行分隔，例：1-2, 3-5） |
| rangePlaceholder | [`UI_COPY.tools.split.rangePlaceholder`](src/content/ui-copy.ts#L389) | 例如：1-2, 3-4 |
| everyNLabel | [`UI_COPY.tools.split.everyNLabel`](src/content/ui-copy.ts#L390) | 每份包含頁數 |
| runBtn | [`UI_COPY.tools.split.runBtn`](src/content/ui-copy.ts#L391) | 開始拆分 PDF |
| invalidRangeTitle | [`UI_COPY.tools.split.invalidRangeTitle`](src/content/ui-copy.ts#L392) | 拆分範圍設定不正確 |
| invalidRangeFallback | [`UI_COPY.tools.split.invalidRangeFallback`](src/content/ui-copy.ts#L393) | 請確認已輸入有效的頁碼範圍。 |

### 整理頁面（#/organize）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.organize.title`](src/content/ui-copy.ts#L397) | 整理頁面 |
| description | [`UI_COPY.tools.organize.description`](src/content/ui-copy.ts#L398) | 拖曳縮圖排序、刪除頁面，或插入其他 PDF 的頁面。 |
| steps | [`UI_COPY.tools.organize.steps`](src/content/ui-copy.ts#L399) | 1. 選擇檔案 / 2. 排序、刪除與插入 / 3. 重組輸出 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.organize.dropzone.title`](src/content/ui-copy.ts#L406) | 拖曳一份 PDF 到這裡開始整理頁面 |
| dropzone / subtitle | [`UI_COPY.tools.organize.dropzone.subtitle`](src/content/ui-copy.ts#L407) | 可拖曳縮圖排序、刪除，或插入其他 PDF 頁面 |
| dropzone / buttonText | [`UI_COPY.tools.organize.dropzone.buttonText`](src/content/ui-copy.ts#L408) | 選擇主 PDF 檔案 |
| insertBtn | [`UI_COPY.tools.organize.insertBtn`](src/content/ui-copy.ts#L410) | 插入其他 PDF 頁面 |
| resetFileBtn | [`UI_COPY.tools.organize.resetFileBtn`](src/content/ui-copy.ts#L411) | 重新選檔 |
| tip | [`UI_COPY.tools.organize.tip`](src/content/ui-copy.ts#L412) | 可拖曳縮圖排序，或點卡片下方的左移／右移／刪除。 |
| emptyText | [`UI_COPY.tools.organize.emptyText`](src/content/ui-copy.ts#L413) | 頁面已全數刪除，請插入其他 PDF 或重新選檔。 |
| runBtn | [`UI_COPY.tools.organize.runBtn`](src/content/ui-copy.ts#L414) | 儲存整理後的 PDF |

### 旋轉頁面（#/rotate）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.rotate.title`](src/content/ui-copy.ts#L418) | 旋轉頁面 |
| description | [`UI_COPY.tools.rotate.description`](src/content/ui-copy.ts#L419) | 單頁或整份旋轉 PDF，依原方向累加角度並即時預覽。 |
| steps | [`UI_COPY.tools.rotate.steps`](src/content/ui-copy.ts#L420) | 1. 選擇檔案 / 2. 調整旋轉角度 / 3. 儲存變更 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.rotate.dropzone.title`](src/content/ui-copy.ts#L427) | 拖曳一份 PDF 到這裡調整頁面方向 |
| dropzone / subtitle | [`UI_COPY.tools.rotate.dropzone.subtitle`](src/content/ui-copy.ts#L428) | 支援單頁順／逆時針 90°，或一次旋轉全部頁面 |
| dropzone / buttonText | [`UI_COPY.tools.rotate.dropzone.buttonText`](src/content/ui-copy.ts#L429) | 選擇 PDF 檔案 |
| allLeftBtn | [`UI_COPY.tools.rotate.allLeftBtn`](src/content/ui-copy.ts#L431) |  全部左轉 90° |
| allRightBtn | [`UI_COPY.tools.rotate.allRightBtn`](src/content/ui-copy.ts#L432) |  全部右轉 90° |
| all180Btn | [`UI_COPY.tools.rotate.all180Btn`](src/content/ui-copy.ts#L433) | 全部轉 180° |
| resetAllBtn | [`UI_COPY.tools.rotate.resetAllBtn`](src/content/ui-copy.ts#L434) | 重設角度 |
| runBtn | [`UI_COPY.tools.rotate.runBtn`](src/content/ui-copy.ts#L435) | 套用旋轉並儲存 PDF |

### 裁剪頁面（#/crop）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.crop.title`](src/content/ui-copy.ts#L439) | 裁剪頁面 |
| description | [`UI_COPY.tools.crop.description`](src/content/ui-copy.ts#L440) | 調整頁面可見邊界並即時預覽裁剪範圍。 |
| steps | [`UI_COPY.tools.crop.steps`](src/content/ui-copy.ts#L441) | 1. 選擇檔案 / 2. 設定裁剪邊距 / 3. 套用裁剪 / 4. 下載檔案 |
| warning / title | [`UI_COPY.tools.crop.warning.title`](src/content/ui-copy.ts#L448) | 重要提醒：裁剪只是隱藏，內容仍在檔案裡 |
| warning / message | [`UI_COPY.tools.crop.warning.message`](src/content/ui-copy.ts#L449) | 裁剪僅修改可視邊界，被裁掉的文字與圖片仍在檔案內，其他人仍可還原或抽取。 |
| warning / suggestion | [`UI_COPY.tools.crop.warning.suggestion`](src/content/ui-copy.ts#L451) | 請勿用裁剪遮蔽個資或機密；需徹底移除請改用「標記密文」。 |
| dropzone / title | [`UI_COPY.tools.crop.dropzone.title`](src/content/ui-copy.ts#L454) | 拖曳一份 PDF 到這裡設定裁剪範圍 |
| dropzone / subtitle | [`UI_COPY.tools.crop.dropzone.subtitle`](src/content/ui-copy.ts#L455) | 支援 %、mm、pt 單位，並對應已旋轉頁面 |
| dropzone / buttonText | [`UI_COPY.tools.crop.dropzone.buttonText`](src/content/ui-copy.ts#L456) | 選擇 PDF 檔案 |
| previewTitle | [`UI_COPY.tools.crop.previewTitle`](src/content/ui-copy.ts#L458) | 即時裁剪預覽（陰影區將被隱藏） |
| unitLabel | [`UI_COPY.tools.crop.unitLabel`](src/content/ui-copy.ts#L459) | 邊距單位 |
| scopeLabel | [`UI_COPY.tools.crop.scopeLabel`](src/content/ui-copy.ts#L460) | 套用頁面範圍 |
| thumbHeading | [`UI_COPY.tools.crop.thumbHeading`](src/content/ui-copy.ts#L461) | 點選頁面切換上方預覽： |
| runBtn | [`UI_COPY.tools.crop.runBtn`](src/content/ui-copy.ts#L462) | 套用裁剪並儲存 PDF |

### 加上頁碼（#/page-numbers）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.pageNumbers.title`](src/content/ui-copy.ts#L466) | 加上頁碼 |
| description | [`UI_COPY.tools.pageNumbers.description`](src/content/ui-copy.ts#L467) | 自訂頁碼位置、格式與起始編號，支援繁體中文並保留原方向。 |
| steps | [`UI_COPY.tools.pageNumbers.steps`](src/content/ui-copy.ts#L468) | 1. 選擇檔案 / 2. 設定頁碼樣式 / 3. 寫入頁碼 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.pageNumbers.dropzone.title`](src/content/ui-copy.ts#L475) | 拖曳一份 PDF 到這裡加上頁碼 |
| dropzone / subtitle | [`UI_COPY.tools.pageNumbers.dropzone.subtitle`](src/content/ui-copy.ts#L476) | 含中文自動載入思源黑體，純數字免額外字型 |
| dropzone / buttonText | [`UI_COPY.tools.pageNumbers.dropzone.buttonText`](src/content/ui-copy.ts#L477) | 選擇 PDF 檔案 |
| previewTitle | [`UI_COPY.tools.pageNumbers.previewTitle`](src/content/ui-copy.ts#L479) | 頁碼位置示意預覽 |
| positionLabel | [`UI_COPY.tools.pageNumbers.positionLabel`](src/content/ui-copy.ts#L480) | 頁碼位置 |
| presetLabel | [`UI_COPY.tools.pageNumbers.presetLabel`](src/content/ui-copy.ts#L481) | 常用格式 |
| templateLabel | [`UI_COPY.tools.pageNumbers.templateLabel`](src/content/ui-copy.ts#L482) | 頁碼模板（{n} 頁號、{total} 總頁、{roc_date} 民國年、{date} 西元年） |
| startNumberLabel | [`UI_COPY.tools.pageNumbers.startNumberLabel`](src/content/ui-copy.ts#L483) | 起始號碼 |
| fromPageLabel | [`UI_COPY.tools.pageNumbers.fromPageLabel`](src/content/ui-copy.ts#L484) | 從第幾頁開始標示（跳過封面可填 2） |
| fontSizeLabel | [`UI_COPY.tools.pageNumbers.fontSizeLabel`](src/content/ui-copy.ts#L485) | 字體大小（pt） |
| colorLabel | [`UI_COPY.tools.pageNumbers.colorLabel`](src/content/ui-copy.ts#L486) | 文字顏色 |
| runBtn | [`UI_COPY.tools.pageNumbers.runBtn`](src/content/ui-copy.ts#L487) | 加上頁碼並儲存 PDF |

### 加上浮水印（#/watermark）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.watermark.title`](src/content/ui-copy.ts#L491) | 加上浮水印 |
| description | [`UI_COPY.tools.watermark.description`](src/content/ui-copy.ts#L492) | 疊加文字或圖片浮水印，支援繁體中文，可調透明度、角度與平鋪方式。 |
| steps | [`UI_COPY.tools.watermark.steps`](src/content/ui-copy.ts#L493) | 1. 選擇檔案 / 2. 設定浮水印 / 3. 疊加處理 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.watermark.dropzone.title`](src/content/ui-copy.ts#L500) | 拖曳一份 PDF 到這裡加上浮水印 |
| dropzone / subtitle | [`UI_COPY.tools.watermark.dropzone.subtitle`](src/content/ui-copy.ts#L501) | 支援文字與 PNG／JPG 圖片，全程本機完成 |
| dropzone / buttonText | [`UI_COPY.tools.watermark.dropzone.buttonText`](src/content/ui-copy.ts#L502) | 選擇 PDF 檔案 |
| previewTitle | [`UI_COPY.tools.watermark.previewTitle`](src/content/ui-copy.ts#L504) | 首頁浮水印即時預覽 |
| textModeBtn | [`UI_COPY.tools.watermark.textModeBtn`](src/content/ui-copy.ts#L505) | 文字浮水印 |
| imageModeBtn | [`UI_COPY.tools.watermark.imageModeBtn`](src/content/ui-copy.ts#L506) | 圖片浮水印 |
| defaultText | [`UI_COPY.tools.watermark.defaultText`](src/content/ui-copy.ts#L507) | 僅供內部審閱 |
| textLabel | [`UI_COPY.tools.watermark.textLabel`](src/content/ui-copy.ts#L508) | 浮水印文字（支援繁體中文） |
| insertDateBtn | [`UI_COPY.tools.watermark.insertDateBtn`](src/content/ui-copy.ts#L509) | 插入今日日期 |
| runBtn | [`UI_COPY.tools.watermark.runBtn`](src/content/ui-copy.ts#L510) | 加上浮水印並儲存 PDF |
| emptyTextTitle | [`UI_COPY.tools.watermark.emptyTextTitle`](src/content/ui-copy.ts#L511) | 尚未輸入浮水印文字 |
| emptyTextMessage | [`UI_COPY.tools.watermark.emptyTextMessage`](src/content/ui-copy.ts#L512) | 請先輸入要疊加的文字內容。 |
| emptyTextSuggestion | [`UI_COPY.tools.watermark.emptyTextSuggestion`](src/content/ui-copy.ts#L513) | 例如輸入「僅供內部審閱」。 |
| emptyImageTitle | [`UI_COPY.tools.watermark.emptyImageTitle`](src/content/ui-copy.ts#L514) | 尚未選擇浮水印圖片 |
| emptyImageMessage | [`UI_COPY.tools.watermark.emptyImageMessage`](src/content/ui-copy.ts#L515) | 請先上傳 PNG 或 JPG 圖片作為浮水印。 |
| emptyImageSuggestion | [`UI_COPY.tools.watermark.emptyImageSuggestion`](src/content/ui-copy.ts#L516) | 點選上方「選擇浮水印圖片」上傳。 |

### JPG / PNG 轉 PDF（#/images-to-pdf）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.imagesToPdf.title`](src/content/ui-copy.ts#L521) | JPG / PNG 轉 PDF |
| description | [`UI_COPY.tools.imagesToPdf.description`](src/content/ui-copy.ts#L522) | 將多張 JPG／PNG／WebP 組合成 PDF；自動依 EXIF 校正直拍方向，可調順序、紙張與邊距。 |
| steps | [`UI_COPY.tools.imagesToPdf.steps`](src/content/ui-copy.ts#L524) | 1. 選擇圖片 / 2. 排序與版面設定 / 3. 產生 PDF / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.imagesToPdf.dropzone.title`](src/content/ui-copy.ts#L531) | 拖曳多張 JPG／PNG／WebP 到這裡 |
| dropzone / subtitle | [`UI_COPY.tools.imagesToPdf.dropzone.subtitle`](src/content/ui-copy.ts#L532) | 自動依 EXIF 校正方向；可分批追加與排序 |
| dropzone / buttonText | [`UI_COPY.tools.imagesToPdf.dropzone.buttonText`](src/content/ui-copy.ts#L533) | 選擇圖片檔案 |
| addMoreBtn | [`UI_COPY.tools.imagesToPdf.addMoreBtn`](src/content/ui-copy.ts#L535) | ＋ 加入更多圖片 |
| pageSizeLabel | [`UI_COPY.tools.imagesToPdf.pageSizeLabel`](src/content/ui-copy.ts#L536) | 紙張大小 |
| orientationLabel | [`UI_COPY.tools.imagesToPdf.orientationLabel`](src/content/ui-copy.ts#L537) | 頁面方向 |
| marginLabel | [`UI_COPY.tools.imagesToPdf.marginLabel`](src/content/ui-copy.ts#L538) | 頁面邊距 |
| runBtn | [`UI_COPY.tools.imagesToPdf.runBtn`](src/content/ui-copy.ts#L539) | 轉成 PDF |

### PDF 轉 JPG（#/pdf-to-jpg）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.pdfToJpg.title`](src/content/ui-copy.ts#L543) | PDF 轉 JPG |
| description | [`UI_COPY.tools.pdfToJpg.description`](src/content/ui-copy.ts#L544) | 將 PDF 轉存為 JPG 並自動填白底；單頁直接下載，多頁打包為 ZIP。 |
| steps | [`UI_COPY.tools.pdfToJpg.steps`](src/content/ui-copy.ts#L546) | 1. 選擇檔案 / 2. 設定解析度與頁碼 / 3. 逐頁轉圖 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.pdfToJpg.dropzone.title`](src/content/ui-copy.ts#L553) | 拖曳一份 PDF 到這裡轉為 JPG |
| dropzone / subtitle | [`UI_COPY.tools.pdfToJpg.dropzone.subtitle`](src/content/ui-copy.ts#L554) | 可選 96 / 150 / 300 DPI 與品質，支援頁碼範圍 |
| dropzone / buttonText | [`UI_COPY.tools.pdfToJpg.dropzone.buttonText`](src/content/ui-copy.ts#L555) | 選擇 PDF 檔案 |
| previewTitle | [`UI_COPY.tools.pdfToJpg.previewTitle`](src/content/ui-copy.ts#L557) | 第 1 頁預覽 |
| dpiLabel | [`UI_COPY.tools.pdfToJpg.dpiLabel`](src/content/ui-copy.ts#L558) | 輸出解析度（DPI） |
| scopeLabel | [`UI_COPY.tools.pdfToJpg.scopeLabel`](src/content/ui-copy.ts#L559) | 轉換頁面範圍 |
| runBtn | [`UI_COPY.tools.pdfToJpg.runBtn`](src/content/ui-copy.ts#L560) | 開始轉成 JPG |

### 簽名 PDF（#/sign）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.sign.title`](src/content/ui-copy.ts#L564) | 簽名 PDF |
| description | [`UI_COPY.tools.sign.description`](src/content/ui-copy.ts#L565) | 手寫或上傳簽名圖檔，拖曳移動與縮放，支援多組簽名與已旋轉頁面。 |
| steps | [`UI_COPY.tools.sign.steps`](src/content/ui-copy.ts#L566) | 1. 選擇檔案 / 2. 建立並放置簽名 / 3. 寫入簽名 / 4. 下載檔案 |
| disclaimer / title | [`UI_COPY.tools.sign.disclaimer.title`](src/content/ui-copy.ts#L573) | 重要聲明：這不是數位憑證簽章 |
| disclaimer / message | [`UI_COPY.tools.sign.disclaimer.message`](src/content/ui-copy.ts#L574) | 本工具僅將手寫或圖片簽名疊加於頁面，不含憑證機構（CA）數位憑證或加密防竄改驗證。 |
| disclaimer / suggestion | [`UI_COPY.tools.sign.disclaimer.suggestion`](src/content/ui-copy.ts#L576) | 若文件要求具備法律效力的數位憑證簽章，請使用主管機關或專業簽章系統。 |
| dropzone / title | [`UI_COPY.tools.sign.dropzone.title`](src/content/ui-copy.ts#L579) | 拖曳一份 PDF 到這裡加上簽名 |
| dropzone / subtitle | [`UI_COPY.tools.sign.dropzone.subtitle`](src/content/ui-copy.ts#L580) | 按需渲染預覽頁，大檔也能快速開啟；支援已旋轉頁面 |
| dropzone / buttonText | [`UI_COPY.tools.sign.dropzone.buttonText`](src/content/ui-copy.ts#L581) | 選擇 PDF 檔案 |
| tabDraw | [`UI_COPY.tools.sign.tabDraw`](src/content/ui-copy.ts#L583) | 手寫簽名 |
| tabUpload | [`UI_COPY.tools.sign.tabUpload`](src/content/ui-copy.ts#L584) | 上傳簽名圖片 |

### 填寫表單（#/fill-form）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.fillForm.title`](src/content/ui-copy.ts#L588) | 填寫表單 |
| description | [`UI_COPY.tools.fillForm.description`](src/content/ui-copy.ts#L589) | 填寫 PDF 既有表單欄位，支援繁體中文嵌入與固定為不可編輯。 |
| steps | [`UI_COPY.tools.fillForm.steps`](src/content/ui-copy.ts#L591) | 1. 選擇表單 PDF / 2. 填寫欄位並預覽 / 3. 寫入表單 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.fillForm.dropzone.title`](src/content/ui-copy.ts#L598) | 拖曳含表單欄位的 PDF 到這裡 |
| dropzone / subtitle | [`UI_COPY.tools.fillForm.dropzone.subtitle`](src/content/ui-copy.ts#L599) | 含中文自動載入思源黑體，確保其他閱讀器正常顯示 |
| dropzone / buttonText | [`UI_COPY.tools.fillForm.dropzone.buttonText`](src/content/ui-copy.ts#L600) | 選擇 PDF 表單 |
| flattenLabel | [`UI_COPY.tools.fillForm.flattenLabel`](src/content/ui-copy.ts#L602) | 固定為不可編輯 |
| flattenHint | [`UI_COPY.tools.fillForm.flattenHint`](src/content/ui-copy.ts#L603) | 勾選後內容會寫入頁面，輸出後無法再編輯。 |
| previewTitle | [`UI_COPY.tools.fillForm.previewTitle`](src/content/ui-copy.ts#L604) | 表單頁面參考預覽 |
| runBtn | [`UI_COPY.tools.fillForm.runBtn`](src/content/ui-copy.ts#L605) | 儲存填寫後的 PDF |

### 掃描為 PDF（#/scan）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.scan.title`](src/content/ui-copy.ts#L609) | 掃描為 PDF |
| description | [`UI_COPY.tools.scan.description`](src/content/ui-copy.ts#L610) | 使用本機相機連續拍照成 PDF（不做透視校正）；也可直接選取照片。 |
| steps | [`UI_COPY.tools.scan.steps`](src/content/ui-copy.ts#L612) | 1. 拍攝或選取照片 / 2. 調整順序與版面 / 3. 產生 PDF / 4. 下載檔案 |
| modeOriginal | [`UI_COPY.tools.scan.modeOriginal`](src/content/ui-copy.ts#L618) | 原圖 |
| modeBw | [`UI_COPY.tools.scan.modeBw`](src/content/ui-copy.ts#L619) | 黑白（高對比） |
| startCamBtn | [`UI_COPY.tools.scan.startCamBtn`](src/content/ui-copy.ts#L620) |  開啟相機拍照 |
| stopCamBtn | [`UI_COPY.tools.scan.stopCamBtn`](src/content/ui-copy.ts#L621) | 關閉相機 |
| pickPhotoBtn | [`UI_COPY.tools.scan.pickPhotoBtn`](src/content/ui-copy.ts#L622) | 從相簿／本機選取照片 |
| snapBtn | [`UI_COPY.tools.scan.snapBtn`](src/content/ui-copy.ts#L623) | 拍攝這一頁 |
| scanHint | [`UI_COPY.tools.scan.scanHint`](src/content/ui-copy.ts#L624) | 將文件放在明亮平坦處，對齊後按「拍攝這一頁」（不做透視校正）。 |
| clearShotsBtn | [`UI_COPY.tools.scan.clearShotsBtn`](src/content/ui-copy.ts#L625) | 清空已拍頁面 |
| pageSizeLabel | [`UI_COPY.tools.scan.pageSizeLabel`](src/content/ui-copy.ts#L626) | 輸出紙張大小 |
| runBtn | [`UI_COPY.tools.scan.runBtn`](src/content/ui-copy.ts#L627) | 匯出掃描 PDF |

### 證件影本（#/id-copy）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.idCopy.title`](src/content/ui-copy.ts#L632) | 證件影本 |
| description | [`UI_COPY.tools.idCopy.description`](src/content/ui-copy.ts#L633) | 正反面證件依標準比例排於 A4，加註用途浮水印並預設轉圖防移除。 |
| steps | [`UI_COPY.tools.idCopy.steps`](src/content/ui-copy.ts#L634) | 1. 匯入證件 / 2. 旋轉裁切與浮水印 / 3. 產生 A4 影本 / 4. 下載檔案 |
| frontLabel | [`UI_COPY.tools.idCopy.frontLabel`](src/content/ui-copy.ts#L640) | 證件正面 |
| backLabel | [`UI_COPY.tools.idCopy.backLabel`](src/content/ui-copy.ts#L641) | 證件反面（選填） |
| pickImageBtn | [`UI_COPY.tools.idCopy.pickImageBtn`](src/content/ui-copy.ts#L642) | 選擇圖片 |
| replaceImageBtn | [`UI_COPY.tools.idCopy.replaceImageBtn`](src/content/ui-copy.ts#L643) | 更換圖片 |
| rotLeftBtn | [`UI_COPY.tools.idCopy.rotLeftBtn`](src/content/ui-copy.ts#L644) | 左轉 |
| rotRightBtn | [`UI_COPY.tools.idCopy.rotRightBtn`](src/content/ui-copy.ts#L645) | 右轉 |
| resetCropBtn | [`UI_COPY.tools.idCopy.resetCropBtn`](src/content/ui-copy.ts#L646) | 重設裁切 |
| removeBtn | [`UI_COPY.tools.idCopy.removeBtn`](src/content/ui-copy.ts#L647) | 移除 |
| sideHint | [`UI_COPY.tools.idCopy.sideHint`](src/content/ui-copy.ts#L648) | 支援 JPG／PNG／WebP，自動校正方向；拖曳可裁切背景。 |
| previewTitle | [`UI_COPY.tools.idCopy.previewTitle`](src/content/ui-copy.ts#L649) | A4 證件影本即時預覽 |
| scaleLabel | [`UI_COPY.tools.idCopy.scaleLabel`](src/content/ui-copy.ts#L650) | 證件尺寸比例 |
| scale1Btn | [`UI_COPY.tools.idCopy.scale1Btn`](src/content/ui-copy.ts#L651) | 實體大小 1:1（預設） |
| scale13Btn | [`UI_COPY.tools.idCopy.scale13Btn`](src/content/ui-copy.ts#L652) | 放大 1.3 倍 |
| scaleCustomBtn | [`UI_COPY.tools.idCopy.scaleCustomBtn`](src/content/ui-copy.ts#L653) | 自訂 |
| watermarkLabel | [`UI_COPY.tools.idCopy.watermarkLabel`](src/content/ui-copy.ts#L654) | 用途浮水印 |
| watermarkDefault | [`UI_COPY.tools.idCopy.watermarkDefault`](src/content/ui-copy.ts#L655) | 僅供＿＿＿＿使用 |
| watermarkPresets | [`UI_COPY.tools.idCopy.watermarkPresets`](src/content/ui-copy.ts#L656) | 租屋簽約 / 辦理門號 / 求職應徵 / 開戶申請 |
| dateCheckLabel | [`UI_COPY.tools.idCopy.dateCheckLabel`](src/content/ui-copy.ts#L657) | 附加當日日期 |
| flattenLabel | [`UI_COPY.tools.idCopy.flattenLabel`](src/content/ui-copy.ts#L658) | 合併為圖片輸出（防移除浮水印） |
| flattenHint | [`UI_COPY.tools.idCopy.flattenHint`](src/content/ui-copy.ts#L659) | 轉為高解析影像並清除中繼資料，防直接刪除浮水印；仍無法防範修圖竄改。 |
| runBtn | [`UI_COPY.tools.idCopy.runBtn`](src/content/ui-copy.ts#L661) | 產生 A4 證件影本 PDF |

### 送件包整理（#/packet）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.packet.title`](src/content/ui-copy.ts#L665) | 送件包整理 |
| description | [`UI_COPY.tools.packet.description`](src/content/ui-copy.ts#L666) | 混放 PDF 與圖片排序、旋轉或刪除，統一 A4 並可壓縮至指定大小。 |
| steps | [`UI_COPY.tools.packet.steps`](src/content/ui-copy.ts#L667) | 1. 混放檔案 / 2. 排序與調整 / 3. 整理輸出 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.packet.dropzone.title`](src/content/ui-copy.ts#L674) | 拖曳 PDF 與圖片到這裡混合整理 |
| dropzone / subtitle | [`UI_COPY.tools.packet.dropzone.subtitle`](src/content/ui-copy.ts#L675) | 可混放證件、存摺照片與證明 PDF，支援後續追加 |
| dropzone / buttonText | [`UI_COPY.tools.packet.dropzone.buttonText`](src/content/ui-copy.ts#L676) | 選擇 PDF 或圖片 |
| addMoreBtn | [`UI_COPY.tools.packet.addMoreBtn`](src/content/ui-copy.ts#L678) | 追加檔案 |
| emptyText | [`UI_COPY.tools.packet.emptyText`](src/content/ui-copy.ts#L679) | 清單目前為空，請拖曳或選擇 PDF／圖片。 |
| paperLabel | [`UI_COPY.tools.packet.paperLabel`](src/content/ui-copy.ts#L680) | 頁面尺寸 |
| paperA4Btn | [`UI_COPY.tools.packet.paperA4Btn`](src/content/ui-copy.ts#L681) | 統一轉為 A4（預設） |
| paperOrigBtn | [`UI_COPY.tools.packet.paperOrigBtn`](src/content/ui-copy.ts#L682) | 保留原尺寸 |
| filenameLabel | [`UI_COPY.tools.packet.filenameLabel`](src/content/ui-copy.ts#L683) | 輸出檔名 |
| filenameDefault | [`UI_COPY.tools.packet.filenameDefault`](src/content/ui-copy.ts#L684) | 送件資料包 |
| insertRocDateBtn | [`UI_COPY.tools.packet.insertRocDateBtn`](src/content/ui-copy.ts#L685) | 插入民國年日期 |
| compressCheckLabel | [`UI_COPY.tools.packet.compressCheckLabel`](src/content/ui-copy.ts#L686) | 壓縮至指定大小（保留文字） |
| runBtn | [`UI_COPY.tools.packet.runBtn`](src/content/ui-copy.ts#L687) | 整理並匯出送件包 PDF |
| unsupportedFileTitle | [`UI_COPY.tools.packet.unsupportedFileTitle`](src/content/ui-copy.ts#L688) | 不支援的檔案格式 |
| unsupportedFileSuggestion | [`UI_COPY.tools.packet.unsupportedFileSuggestion`](src/content/ui-copy.ts#L689) | 已略過此檔，請選擇 PDF 或常見圖片格式。 |

### 省紙排版（#/nup）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.nup.title`](src/content/ui-copy.ts#L693) | 省紙排版 |
| description | [`UI_COPY.tools.nup.description`](src/content/ui-copy.ts#L694) | 以 2 合 1 或 4 合 1 等比拼版至 A4／Letter，適合日常與超商省紙列印。 |
| steps | [`UI_COPY.tools.nup.steps`](src/content/ui-copy.ts#L695) | 1. 選擇檔案 / 2. 選擇格數與版面 / 3. 拼版處理 / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.nup.dropzone.title`](src/content/ui-copy.ts#L702) | 拖曳多頁 PDF 到這裡進行拼版 |
| dropzone / subtitle | [`UI_COPY.tools.nup.dropzone.subtitle`](src/content/ui-copy.ts#L703) | 維持長寬比等比縮放，正確處理直橫混排與空白格 |
| dropzone / buttonText | [`UI_COPY.tools.nup.dropzone.buttonText`](src/content/ui-copy.ts#L704) | 選擇 PDF 檔案 |
| previewTitle | [`UI_COPY.tools.nup.previewTitle`](src/content/ui-copy.ts#L706) | 第 1 張拼版預覽 |
| perSheetLabel | [`UI_COPY.tools.nup.perSheetLabel`](src/content/ui-copy.ts#L707) | 每張格數 |
| per2Btn | [`UI_COPY.tools.nup.per2Btn`](src/content/ui-copy.ts#L708) | 2 合 1（預設） |
| per4Btn | [`UI_COPY.tools.nup.per4Btn`](src/content/ui-copy.ts#L709) | 4 合 1 |
| paperSizeLabel | [`UI_COPY.tools.nup.paperSizeLabel`](src/content/ui-copy.ts#L710) | 紙張大小 |
| orientationLabel | [`UI_COPY.tools.nup.orientationLabel`](src/content/ui-copy.ts#L711) | 紙張方向 |
| marginLabel | [`UI_COPY.tools.nup.marginLabel`](src/content/ui-copy.ts#L712) | 邊距與間距 |
| borderCheckLabel | [`UI_COPY.tools.nup.borderCheckLabel`](src/content/ui-copy.ts#L713) | 加上細灰邊框 |
| runBtn | [`UI_COPY.tools.nup.runBtn`](src/content/ui-copy.ts#L714) | 產生省紙排版 PDF |

### 加密保護（#/protect）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.protect.title`](src/content/ui-copy.ts#L719) | 加密保護 |
| description | [`UI_COPY.tools.protect.description`](src/content/ui-copy.ts#L720) | 使用 QPDF 在本機為 PDF 加上 AES-256 密碼保護。 |
| steps | [`UI_COPY.tools.protect.steps`](src/content/ui-copy.ts#L721) | 1. 選擇檔案 / 2. 設定開啟密碼 / 3. 本機加密 / 4. 下載檔案 |
| notice / title | [`UI_COPY.tools.protect.notice.title`](src/content/ui-copy.ts#L728) | 密碼僅在本機加密、不會上傳，忘記密碼將無法找回 |
| notice / message | [`UI_COPY.tools.protect.notice.message`](src/content/ui-copy.ts#L729) | 採用 AES-256 加密；忘記開啟密碼將無法還原，請妥善保存。 |
| dropzone / title | [`UI_COPY.tools.protect.dropzone.title`](src/content/ui-copy.ts#L732) | 拖曳一份 PDF 到這裡設定密碼保護 |
| dropzone / subtitle | [`UI_COPY.tools.protect.dropzone.subtitle`](src/content/ui-copy.ts#L733) | 採用 AES-256 加密，所有處理皆於本機完成 |
| dropzone / buttonText | [`UI_COPY.tools.protect.dropzone.buttonText`](src/content/ui-copy.ts#L734) | 選擇 PDF 檔案 |
| passwordLabel | [`UI_COPY.tools.protect.passwordLabel`](src/content/ui-copy.ts#L736) | 開啟密碼 |
| passwordPlaceholder | [`UI_COPY.tools.protect.passwordPlaceholder`](src/content/ui-copy.ts#L737) | 請輸入開啟密碼 |
| confirmLabel | [`UI_COPY.tools.protect.confirmLabel`](src/content/ui-copy.ts#L738) | 確認開啟密碼 |
| confirmPlaceholder | [`UI_COPY.tools.protect.confirmPlaceholder`](src/content/ui-copy.ts#L739) | 請再次輸入開啟密碼 |
| advancedSummary | [`UI_COPY.tools.protect.advancedSummary`](src/content/ui-copy.ts#L740) | 進階權限設定（選填） |
| ownerLabel | [`UI_COPY.tools.protect.ownerLabel`](src/content/ui-copy.ts#L741) | 擁有者密碼（留空則與開啟密碼相同） |
| ownerPlaceholder | [`UI_COPY.tools.protect.ownerPlaceholder`](src/content/ui-copy.ts#L742) | 選填：用於變更權限的管理密碼 |
| allowPrint | [`UI_COPY.tools.protect.allowPrint`](src/content/ui-copy.ts#L743) | 允許列印文件 |
| allowCopy | [`UI_COPY.tools.protect.allowCopy`](src/content/ui-copy.ts#L744) | 允許複製文字與圖片 |
| allowModify | [`UI_COPY.tools.protect.allowModify`](src/content/ui-copy.ts#L745) | 允許修改與註解文件 |
| runBtn | [`UI_COPY.tools.protect.runBtn`](src/content/ui-copy.ts#L746) | 以 AES-256 加密 PDF |
| emptyPwdTitle | [`UI_COPY.tools.protect.emptyPwdTitle`](src/content/ui-copy.ts#L747) | 尚未輸入開啟密碼 |
| emptyPwdMessage | [`UI_COPY.tools.protect.emptyPwdMessage`](src/content/ui-copy.ts#L748) | 請先輸入您要設定的開啟密碼。 |
| emptyPwdSuggestion | [`UI_COPY.tools.protect.emptyPwdSuggestion`](src/content/ui-copy.ts#L749) | 建議使用 8 碼以上英數密碼。 |
| mismatchTitle | [`UI_COPY.tools.protect.mismatchTitle`](src/content/ui-copy.ts#L750) | 兩次輸入的密碼不一致 |
| mismatchMessage | [`UI_COPY.tools.protect.mismatchMessage`](src/content/ui-copy.ts#L751) | 「開啟密碼」與「確認開啟密碼」內容不同。 |
| mismatchSuggestion | [`UI_COPY.tools.protect.mismatchSuggestion`](src/content/ui-copy.ts#L752) | 可點「顯示」核對後再加密。 |

### 解除密碼（#/unlock）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.unlock.title`](src/content/ui-copy.ts#L756) | 解除密碼 |
| description | [`UI_COPY.tools.unlock.description`](src/content/ui-copy.ts#L757) | 輸入已知密碼移除加密，輸出無密碼 PDF 供閱讀或編輯。 |
| steps | [`UI_COPY.tools.unlock.steps`](src/content/ui-copy.ts#L758) | 1. 選擇加密檔 / 2. 輸入已知密碼 / 3. 本機解鎖 / 4. 下載檔案 |
| notice / title | [`UI_COPY.tools.unlock.notice.title`](src/content/ui-copy.ts#L765) | 僅支援您已知密碼的檔案，不做任何密碼破解 |
| notice / message | [`UI_COPY.tools.unlock.notice.message`](src/content/ui-copy.ts#L766) | 密碼僅於本機交給 QPDF 解密，不上傳外部伺服器。 |
| dropzone / title | [`UI_COPY.tools.unlock.dropzone.title`](src/content/ui-copy.ts#L769) | 拖曳受密碼保護的 PDF 到這裡 |
| dropzone / subtitle | [`UI_COPY.tools.unlock.dropzone.subtitle`](src/content/ui-copy.ts#L770) | 輸入正確密碼後即可移除加密保護 |
| dropzone / buttonText | [`UI_COPY.tools.unlock.dropzone.buttonText`](src/content/ui-copy.ts#L771) | 選擇加密 PDF 檔案 |
| passwordLabel | [`UI_COPY.tools.unlock.passwordLabel`](src/content/ui-copy.ts#L773) | 請輸入此 PDF 的密碼（若僅有權限限制可留空直接解鎖） |
| passwordPlaceholder | [`UI_COPY.tools.unlock.passwordPlaceholder`](src/content/ui-copy.ts#L774) | 輸入開啟密碼或擁有者密碼 |
| runBtn | [`UI_COPY.tools.unlock.runBtn`](src/content/ui-copy.ts#L775) | 解除密碼並儲存 PDF |

### 修復 PDF（#/repair）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.repair.title`](src/content/ui-copy.ts#L779) | 修復 PDF |
| description | [`UI_COPY.tools.repair.description`](src/content/ui-copy.ts#L780) | 透過 QPDF 重建受損的交叉參照表與頁面結構；無法修復會直接說明，不輸出假檔。 |
| steps | [`UI_COPY.tools.repair.steps`](src/content/ui-copy.ts#L782) | 1. 選擇受損檔 / 2. 確認檔案 / 3. 嘗試修復 / 4. 預覽與下載 |
| dropzone / title | [`UI_COPY.tools.repair.dropzone.title`](src/content/ui-copy.ts#L789) | 拖曳無法正常開啟或結構異常的 PDF 到這裡 |
| dropzone / subtitle | [`UI_COPY.tools.repair.dropzone.subtitle`](src/content/ui-copy.ts#L790) | 可處理交叉參照表錯位、尾端缺漏 %%EOF 或輕微毀損 |
| dropzone / buttonText | [`UI_COPY.tools.repair.dropzone.buttonText`](src/content/ui-copy.ts#L791) | 選擇受損 PDF 檔案 |
| hint | [`UI_COPY.tools.repair.hint`](src/content/ui-copy.ts#L793) | 點擊後將於背景掃描重建結構，並驗證輸出檔可正常開啟。 |
| runBtn | [`UI_COPY.tools.repair.runBtn`](src/content/ui-copy.ts#L794) | 開始嘗試修復 PDF |

### 壓縮檔案（#/compress）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.compress.title`](src/content/ui-copy.ts#L798) | 壓縮檔案 |
| description | [`UI_COPY.tools.compress.description`](src/content/ui-copy.ts#L799) | 縮小 PDF 並顯示前後大小；預設保留可選取文字，未變小則保留原檔。 |
| steps | [`UI_COPY.tools.compress.steps`](src/content/ui-copy.ts#L801) | 1. 選擇檔案 / 2. 選擇壓縮方式 / 3. 執行壓縮 / 4. 比對與下載 |
| dropzone / title | [`UI_COPY.tools.compress.dropzone.title`](src/content/ui-copy.ts#L808) | 拖曳一份 PDF 到這裡進行壓縮 |
| dropzone / subtitle | [`UI_COPY.tools.compress.dropzone.subtitle`](src/content/ui-copy.ts#L809) | 未經您主動勾選，絕不把整頁文字轉成圖片 |
| dropzone / buttonText | [`UI_COPY.tools.compress.dropzone.buttonText`](src/content/ui-copy.ts#L810) | 選擇 PDF 檔案 |
| modeLabel | [`UI_COPY.tools.compress.modeLabel`](src/content/ui-copy.ts#L812) | 壓縮模式 |
| normalBtn | [`UI_COPY.tools.compress.normalBtn`](src/content/ui-copy.ts#L813) | 普通（無損結構壓縮） |
| strongBtn | [`UI_COPY.tools.compress.strongBtn`](src/content/ui-copy.ts#L814) | 強力（保留文字 + 壓縮圖片） |
| targetBtn | [`UI_COPY.tools.compress.targetBtn`](src/content/ui-copy.ts#L815) | 指定目標大小 |
| normalDesc | [`UI_COPY.tools.compress.normalDesc`](src/content/ui-copy.ts#L816) | 以 QPDF 壓縮結構並移除冗餘資源，保留原畫質與文字。 |
| strongDesc | [`UI_COPY.tools.compress.strongDesc`](src/content/ui-copy.ts#L817) | 除結構壓縮外，適度重壓內嵌圖片，同時保留可選取文字。 |
| targetDesc | [`UI_COPY.tools.compress.targetDesc`](src/content/ui-copy.ts#L819) | 自動調整內嵌圖片品質與解析度逼近目標大小，優先保留文字。 |
| rasterLabel | [`UI_COPY.tools.compress.rasterLabel`](src/content/ui-copy.ts#L820) | 改用整頁影像重壓（體積更小，但文字將無法選取） |
| rasterHint | [`UI_COPY.tools.compress.rasterHint`](src/content/ui-copy.ts#L821) | 預設關閉；僅建議純掃描檔或無法達標時勾選。 |
| runBtn | [`UI_COPY.tools.compress.runBtn`](src/content/ui-copy.ts#L822) | 開始壓縮 PDF |

### 編輯 PDF（#/edit）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.edit.title`](src/content/ui-copy.ts#L827) | 編輯 PDF |
| description | [`UI_COPY.tools.edit.description`](src/content/ui-copy.ts#L828) | 疊加繁體中文文字、圖片、圖形與螢光標記，不修改原有文字，支援已旋轉頁面。 |
| steps | [`UI_COPY.tools.edit.steps`](src/content/ui-copy.ts#L830) | 1. 選擇檔案 / 2. 新增與調整標註 / 3. 寫入 PDF / 4. 下載檔案 |
| dropzone / title | [`UI_COPY.tools.edit.dropzone.title`](src/content/ui-copy.ts#L837) | 拖曳一份 PDF 到這裡進行標註編輯 |
| dropzone / subtitle | [`UI_COPY.tools.edit.dropzone.subtitle`](src/content/ui-copy.ts#L838) | 按需渲染預覽頁，大檔也能快速開啟；中文字型按需載入 |
| dropzone / buttonText | [`UI_COPY.tools.edit.dropzone.buttonText`](src/content/ui-copy.ts#L839) | 選擇 PDF 檔案 |
| toolSectionLabel | [`UI_COPY.tools.edit.toolSectionLabel`](src/content/ui-copy.ts#L841) | 選擇標註工具 |
| textLabel | [`UI_COPY.tools.edit.textLabel`](src/content/ui-copy.ts#L842) | 標註文字（支援繁體中文） |
| textDefault | [`UI_COPY.tools.edit.textDefault`](src/content/ui-copy.ts#L843) | 審核通過 |
| textPlaceholder | [`UI_COPY.tools.edit.textPlaceholder`](src/content/ui-copy.ts#L844) | 輸入要疊加的文字內容... |
| fontSizeLabel | [`UI_COPY.tools.edit.fontSizeLabel`](src/content/ui-copy.ts#L845) | 字級大小（pt） |
| addTextBtn | [`UI_COPY.tools.edit.addTextBtn`](src/content/ui-copy.ts#L846) | 插入文字到目前頁 |
| imageLabel | [`UI_COPY.tools.edit.imageLabel`](src/content/ui-copy.ts#L847) | 插入圖片（PNG / JPG） |

### 標記密文（#/redact）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.redact.title`](src/content/ui-copy.ts#L851) | 標記密文 |
| description | [`UI_COPY.tools.redact.description`](src/content/ui-copy.ts#L852) | 框選區域後以 200 DPI 影像重建頁面，徹底移除原文字、中繼資料、附件、書籤與註解。 |
| steps | [`UI_COPY.tools.redact.steps`](src/content/ui-copy.ts#L854) | 1. 選擇檔案 / 2. 框選遮蔽區 / 3. 影像重建 PDF / 4. 下載並確認 |
| warning / title | [`UI_COPY.tools.redact.warning.title`](src/content/ui-copy.ts#L861) | 安全提醒：下載前請務必開啟檔案自行確認遮蔽結果 |
| warning / message | [`UI_COPY.tools.redact.warning.message`](src/content/ui-copy.ts#L862) | 標記頁會轉為 200 DPI 影像重建，不殘留原文字與物件，並清除中繼資料、附件、書籤與註解。 |
| warning / suggestion | [`UI_COPY.tools.redact.warning.suggestion`](src/content/ui-copy.ts#L864) | 下載後與分享前，請務必逐頁檢查遮蔽範圍是否完整。 |
| dropzone / title | [`UI_COPY.tools.redact.dropzone.title`](src/content/ui-copy.ts#L867) | 拖曳一份 PDF 到這裡標記密文 |
| dropzone / subtitle | [`UI_COPY.tools.redact.dropzone.subtitle`](src/content/ui-copy.ts#L868) | 全程本機處理，絕不上傳；支援已旋轉頁面與大檔預覽 |
| dropzone / buttonText | [`UI_COPY.tools.redact.dropzone.buttonText`](src/content/ui-copy.ts#L869) | 選擇 PDF 檔案 |
| guideText | [`UI_COPY.tools.redact.guideText`](src/content/ui-copy.ts#L871) | 在右側預覽拖曳即可畫出遮蔽黑框；點選黑框可移動，拖右下角調整大小。 |
| piiTitle | [`UI_COPY.tools.redact.piiTitle`](src/content/ui-copy.ts#L873) | 個資自動偵測建議 |
| scanPiiBtn | [`UI_COPY.tools.redact.scanPiiBtn`](src/content/ui-copy.ts#L874) | 掃描常見個資 |
| applyPiiBtn | [`UI_COPY.tools.redact.applyPiiBtn`](src/content/ui-copy.ts#L875) | 套用勾選項目為遮蔽黑框 |
| allPagesLabel | [`UI_COPY.tools.redact.allPagesLabel`](src/content/ui-copy.ts#L876) | 整份所有頁面一併轉為影像（最高隱私保護） |
| listTitle | [`UI_COPY.tools.redact.listTitle`](src/content/ui-copy.ts#L877) | 已標記的密文遮蔽框 |
| clearPageBtn | [`UI_COPY.tools.redact.clearPageBtn`](src/content/ui-copy.ts#L878) | 清除本頁黑框 |
| cleanTitle | [`UI_COPY.tools.redact.cleanTitle`](src/content/ui-copy.ts#L879) | 自動清除項目 |
| cleanDesc | [`UI_COPY.tools.redact.cleanDesc`](src/content/ui-copy.ts#L880) | 重建時自動清除中繼資料、附件、書籤、註解與表單欄位。 |
| stageHint | [`UI_COPY.tools.redact.stageHint`](src/content/ui-copy.ts#L882) | 空白處拖曳新增黑框；點選可移動，拖右下角可縮放。 |
| runBtn | [`UI_COPY.tools.redact.runBtn`](src/content/ui-copy.ts#L883) | 永久遮蔽並重建 PDF |

### 比較 PDF（#/compare）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.compare.title`](src/content/ui-copy.ts#L887) | 比較 PDF |
| description | [`UI_COPY.tools.compare.description`](src/content/ui-copy.ts#L888) | 比對原版與修改版 PDF 的文字異動與像素差異，並標示頁數增減。 |
| steps | [`UI_COPY.tools.compare.steps`](src/content/ui-copy.ts#L890) | 1. 載入兩份檔案 / 2. 選擇比對模式 / 3. 檢視差異 / 4. 完成校對 |
| labelA | [`UI_COPY.tools.compare.labelA`](src/content/ui-copy.ts#L896) | 原版 PDF（A） |
| statusEmptyA | [`UI_COPY.tools.compare.statusEmptyA`](src/content/ui-copy.ts#L897) | 尚未選擇原版檔案 |
| dropA / title | [`UI_COPY.tools.compare.dropA.title`](src/content/ui-copy.ts#L899) | 選擇原版 PDF |
| dropA / subtitle | [`UI_COPY.tools.compare.dropA.subtitle`](src/content/ui-copy.ts#L900) | 拖曳或點選基準版本 |
| dropA / buttonText | [`UI_COPY.tools.compare.dropA.buttonText`](src/content/ui-copy.ts#L901) | 選擇原版 PDF |
| labelB | [`UI_COPY.tools.compare.labelB`](src/content/ui-copy.ts#L903) | 修改版 PDF（B） |
| statusEmptyB | [`UI_COPY.tools.compare.statusEmptyB`](src/content/ui-copy.ts#L904) | 尚未選擇修改版檔案 |
| dropB / title | [`UI_COPY.tools.compare.dropB.title`](src/content/ui-copy.ts#L906) | 選擇修改版 PDF |
| dropB / subtitle | [`UI_COPY.tools.compare.dropB.subtitle`](src/content/ui-copy.ts#L907) | 拖曳或點選待比對版本 |
| dropB / buttonText | [`UI_COPY.tools.compare.dropB.buttonText`](src/content/ui-copy.ts#L908) | 選擇修改版 PDF |
| modeText | [`UI_COPY.tools.compare.modeText`](src/content/ui-copy.ts#L910) | 文字差異 |
| modeVisual | [`UI_COPY.tools.compare.modeVisual`](src/content/ui-copy.ts#L911) | 畫面差異 |
| visualOverlay | [`UI_COPY.tools.compare.visualOverlay`](src/content/ui-copy.ts#L912) | 差異疊圖 |
| visualSide | [`UI_COPY.tools.compare.visualSide`](src/content/ui-copy.ts#L913) | 並排檢視 |

### PDF 轉 Markdown（#/to-markdown）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.toMarkdown.title`](src/content/ui-copy.ts#L917) | PDF 轉 Markdown |
| description | [`UI_COPY.tools.toMarkdown.description`](src/content/ui-copy.ts#L918) | 依字級與行距推斷標題、清單與簡易表格，支援預覽、複製與下載 .md。 |
| steps | [`UI_COPY.tools.toMarkdown.steps`](src/content/ui-copy.ts#L920) | 1. 選擇檔案 / 2. 抽取文字結構 / 3. 檢視與預覽 / 4. 複製或下載 |
| caveat / title | [`UI_COPY.tools.toMarkdown.caveat.title`](src/content/ui-copy.ts#L927) | 格式轉換說明 |
| caveat / message | [`UI_COPY.tools.toMarkdown.caveat.message`](src/content/ui-copy.ts#L928) | 複雜版面、跨欄表格或公式可能不準，建議先檢視原始碼或預覽確認。 |
| dropzone / title | [`UI_COPY.tools.toMarkdown.dropzone.title`](src/content/ui-copy.ts#L931) | 拖曳一份 PDF 到這裡轉為 Markdown |
| dropzone / subtitle | [`UI_COPY.tools.toMarkdown.dropzone.subtitle`](src/content/ui-copy.ts#L932) | 辨識標題、段落、清單與簡易表格；掃描檔會自動提醒 |
| dropzone / buttonText | [`UI_COPY.tools.toMarkdown.dropzone.buttonText`](src/content/ui-copy.ts#L933) | 選擇 PDF 檔案 |
| copyBtn | [`UI_COPY.tools.toMarkdown.copyBtn`](src/content/ui-copy.ts#L935) | 一鍵複製 |
| downloadBtn | [`UI_COPY.tools.toMarkdown.downloadBtn`](src/content/ui-copy.ts#L936) |  下載 .md 檔 |
| tabSource | [`UI_COPY.tools.toMarkdown.tabSource`](src/content/ui-copy.ts#L937) | Markdown 原始碼 |
| tabPreview | [`UI_COPY.tools.toMarkdown.tabPreview`](src/content/ui-copy.ts#L938) | 簡易預覽 |
| scannedAlert / title | [`UI_COPY.tools.toMarkdown.scannedAlert.title`](src/content/ui-copy.ts#L940) | 幾乎無法抽取到文字內容 |
| scannedAlert / message | [`UI_COPY.tools.toMarkdown.scannedAlert.message`](src/content/ui-copy.ts#L941) | 此檔可能是掃描圖片，請改用 OCR 工具處理。 |
| scannedAlert / suggestion | [`UI_COPY.tools.toMarkdown.scannedAlert.suggestion`](src/content/ui-copy.ts#L942) | 可改用「OCR 文字辨識」辨識繁中與英文，輸出可搜尋 PDF 或純文字。 |

### OCR 文字辨識（#/ocr）

| 頁面／位置 | 對應鍵名 | 目前文字 |
| --- | --- | --- |
| title | [`UI_COPY.tools.ocr.title`](src/content/ui-copy.ts#L947) | OCR 文字辨識 |
| description | [`UI_COPY.tools.ocr.description`](src/content/ui-copy.ts#L948) | 辨識掃描 PDF 中的繁體中文與英文，輸出雙層可搜尋 PDF 與純文字。 |
| steps | [`UI_COPY.tools.ocr.steps`](src/content/ui-copy.ts#L949) | 1. 選擇檔案 / 2. 語言與頁碼 / 3. 逐頁辨識 / 4. 下載結果 |
| dropzone / title | [`UI_COPY.tools.ocr.dropzone.title`](src/content/ui-copy.ts#L956) | 拖曳或選擇 PDF 檔案 |
| dropzone / subtitle | [`UI_COPY.tools.ocr.dropzone.subtitle`](src/content/ui-copy.ts#L957) | 本機執行 OCR，檔案不上傳 |
| dropzone / buttonText | [`UI_COPY.tools.ocr.dropzone.buttonText`](src/content/ui-copy.ts#L958) | 選擇 PDF 檔案 |
| langLabel | [`UI_COPY.tools.ocr.langLabel`](src/content/ui-copy.ts#L960) | 辨識語言 |
| rangeLabel | [`UI_COPY.tools.ocr.rangeLabel`](src/content/ui-copy.ts#L961) | 頁碼範圍 |
| rangePlaceholder | [`UI_COPY.tools.ocr.rangePlaceholder`](src/content/ui-copy.ts#L962) | 留空為全部頁（例：1-3, 5） |
| runBtn | [`UI_COPY.tools.ocr.runBtn`](src/content/ui-copy.ts#L963) | 開始辨識 |