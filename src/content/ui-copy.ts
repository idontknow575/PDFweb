/**
 * 全站介面文案集中設定檔（src/content/ui-copy.ts）
 *
 * 修改本檔中的文字即可同步更新整個網站的介面文案，無需更動各頁程式邏輯。
 * 全站文案總覽對照表請參閱根目錄的 UI_COPY_REVIEW.md。
 */

/** 網站品牌名稱（單一常數，會同步套用至頁首、分頁標題、首頁與頁尾） */
export const BRAND_NAME = 'Edit PDF';

/** 外部連結設定（集中管理） */
export const SITE_LINKS = {
  /** 作者部落格網址 */
  authorBlog: 'https://vellumchor.com/',
  /** GitHub 原始碼儲存庫網址（佔位網址：待專案正式開源後替換為實際連結） */
  githubRepo: 'https://github.com/idontknow575/PDFweb.git',
} as const;

export const UI_COPY = {
  // =========================================================================
  // 1. 品牌與頁尾
  // =========================================================================
  brand: {
    name: BRAND_NAME,
    tagline: '可離線編輯喔!!!',
    homePageTitle: `${BRAND_NAME} — 可離線編輯PDF`,
    routeTitle: (pageName: string) => `${pageName} — ${BRAND_NAME}`,
    footerCopy: `${BRAND_NAME}（AGPL-3.0）· 所有處理均在本地網頁完成，檔案不會上傳、無廣告、無追蹤。`,
    footerPrivacyLink: '隱私與本地驗證',
  },

  // =========================================================================
  // 2. 頁首導覽列與離線狀態列
  // =========================================================================
  header: {
    navAriaLabel: '主導覽',
    navAllTools: '全部工具',
    navPrivacy: '隱私與驗證',
    offlineHint: '存於瀏覽器快取（不會下載，清除資料要重下載）',
    updateBannerText: '有新版離線元件待更新，舊快取已清除。請點選更新以維持功能。',
    updateBannerBtn: '立即更新離線元件',
    offlineNetworkNotice: '目前為離線狀態 — 您仍可繼續使用本機 PDF 編輯工具。',
    offlineUnsupported: '不支援離線快取',
    offlineReady: '可離線使用',
    offlineConfirmed: '已確認',
    offlinePrepare: '準備離線使用',
    offlineUpdate: '更新離線元件',
    offlineRetry: '重試離線準備',
    offlinePreparing: (pct: number) => `準備離線中 ${pct}%`,
    offlineReadyTitle: (sizeText?: string) =>
      sizeText ? `已快取基礎離線元件（約 ${sizeText}）` : '已下載基礎離線元件',
    ocrReady: 'OCR 已離線',
    ocrReadyTitle: (sizeText: string) => `已快取本機 OCR 引擎與繁中／英文語言包（約 ${sizeText}）`,
    ocrDownloading: (pct: number) => `OCR 下載中 ${pct}%`,
    ocrAddBtn: (sizeText: string) => `+ OCR 語言包（約 ${sizeText}）`,
    ocrAddTitle: '額外下載 OCR 繁中／英文語言包供斷網辨識文字使用',
    routeLoading: '正在載入工具模組...',
    routeLoadError: '無法載入此工具模組。若您目前處於斷網狀態，請先連線並點選「準備離線使用」。',
  },

  // =========================================================================
  // 3. 首頁主視覺、分類標題、工具卡片與外部連結卡片
  // =========================================================================
  home: {
    eyebrow: '純網頁、本地處理 · 檔案不上傳 · 無廣告與追蹤',
    title: '把 PDF 處理留在本地完成!',
    lead: `${BRAND_NAME} 是一套完全在本地網頁執行的靜態PDF編輯工具。所有程式庫、字型與離線元件皆放置於本站，不連線外部網域，斷網後也能安心使用。`,
    privacyCta: '查看隱私與斷網驗證步驟',
    cardCta: '開始使用 →',

    /** 首頁五大分類標題與副標題 */
    categories: {
      pages: {
        name: '頁面操作',
        subtitle: '合併、拆分、重新排列與頁面外觀調整',
      },
      convert: {
        name: '轉換與填寫',
        subtitle: '圖片與 PDF 互轉、手寫簽名、表單與相機掃描',
      },
      life: {
        name: '生活辦件',
        subtitle: '證件影本加註浮水印、送件包混合整理與省紙列印拼版',
      },
      file: {
        name: '檔案處理',
        subtitle: '保護密碼、解鎖、修復與檔案瘦身',
      },
      advanced: {
        name: '進階功能',
        subtitle: '標註編輯、安全密文、比對差異與文字辨識',
      },
    },

    /** 首頁工具卡片名稱與簡短說明 */
    toolCards: {
      merge: {
        name: '合併 PDF',
        description: '將多份 PDF 依您指定的順序合併成單一檔案，保留原始頁面大小與旋轉方向。',
      },
      split: {
        name: '拆分 PDF',
        description: '依頁碼範圍拆成多份檔案，多份結果自動打包為 ZIP 下載。',
      },
      organize: {
        name: '整理頁面',
        description: '透過縮圖拖曳排序、刪除多餘頁面，或插入其他檔案的頁面。',
      },
      rotate: {
        name: '旋轉頁面',
        description: '單頁或整份文件順時針／逆時針旋轉校正。',
      },
      crop: {
        name: '裁剪頁面',
        description: '調整頁面可見邊界（僅隱藏邊界外畫面，原始內容仍在檔案裡）。',
      },
      'page-numbers': {
        name: '加上頁碼',
        description: '自訂頁碼位置、繁體中文或數字格式與起始頁號。',
      },
      watermark: {
        name: '加上浮水印',
        description: '疊加文字或圖片浮水印，可調透明度與傾斜角度。',
      },
      'images-to-pdf': {
        name: '圖片轉 PDF',
        description: '將多張 JPG／PNG／WebP 排序、校正方向並設定紙張大小與邊距，組合成 PDF。',
      },
      'pdf-to-jpg': {
        name: 'PDF 轉 JPG',
        description: '將頁面轉為 JPG 圖片，可選 96／150／300 DPI 與品質，多頁自動打包 ZIP。',
      },
      sign: {
        name: '手寫簽名',
        description: '手寫或上傳圖片（可白底去背）拖曳放置於頁面（非數位憑證簽章）。',
      },
      'fill-form': {
        name: '填寫表單',
        description: '填寫 PDF 既有欄位（支援繁體中文），並可選擇固定為不可編輯。',
      },
      scan: {
        name: '掃描為 PDF',
        description: '使用本機相機連續拍照（原圖／黑白）或選取照片匯出為 PDF。',
      },
      'id-copy': {
        name: '證件影本',
        description: '正反面證件依標準比例排於 A4，加註用途浮水印並預設轉圖防拆。',
      },
      packet: {
        name: '送件包整理',
        description: '混放 PDF 與圖片排序、旋轉並統一 A4，可選壓縮至指定大小。',
      },
      nup: {
        name: '省紙排版',
        description: '將多頁 PDF 以 2 合 1 或 4 合 1 等比拼版至 A4／Letter。',
      },
      protect: {
        name: '加密保護',
        description: '使用 QPDF（AES-256）在瀏覽器本機為 PDF 設定開啟密碼與權限。',
      },
      unlock: {
        name: '解除密碼',
        description: '輸入已知密碼後移除文件加密保護（不做密碼破解）。',
      },
      repair: {
        name: '修復 PDF',
        description: '透過 QPDF 嘗試重建受損的交叉參照表與頁面結構，無法修復會直接說明。',
      },
      compress: {
        name: '壓縮檔案',
        description: '提供普通／強力壓縮並顯示前後大小；未變小保留原檔，預設不將整頁轉圖。',
      },
      edit: {
        name: '編輯 PDF',
        description: '在頁面上疊加繁體中文文字、圖片、圖形與螢光標記（不修改原有文字）。',
      },
      redact: {
        name: '標記密文',
        description: '將標記頁以 200 DPI 轉為影像重建全新 PDF，並清除中繼資料、附件、書籤與註解。',
      },
      compare: {
        name: '比較 PDF',
        description: '同時比對原版與修改版 PDF 的文字異動與畫面像素差異，標示頁數增減。',
      },
      'to-markdown': {
        name: 'PDF 轉 Markdown',
        description: '依字級與行距抽取標題、清單與簡易對齊表格，支援預覽、複製與下載 .md。',
      },
      ocr: {
        name: 'OCR 文字辨識',
        description: '本機辨識掃描檔的繁體中文與英文，輸出雙層可搜尋 PDF 與純文字。',
      },
    },

    /** 「進階功能」區尾端的外部連結卡片 */
    externalCards: {
      authorBlog: {
        title: "Ykkm's Blog",
        description: '作者部落格，分享工程筆記、閱讀紀錄與其他作品。',
        cta: '前往閱讀 ↗',
        url: SITE_LINKS.authorBlog,
      },
      github: {
        title: 'GitHub',
        description: '開源原始碼（AGPL-3.0），歡迎檢視程式或回報問題。',
        cta: '前往檢視 ↗',
        url: SITE_LINKS.githubRepo,
      },
    },
  },

  // =========================================================================
  // 4. 隱私與驗證頁（#/privacy）
  // =========================================================================
  privacy: {
    title: '隱私與驗證',
    lead: '所有 PDF 處理皆在瀏覽器本機完成，檔案不上傳、無後端伺服器，也無廣告與追蹤。',
    stepsTitle: '3 步驟親自斷網驗證',
    steps: [
      '點選下方或頁首「準備離線使用」，等待顯示「可離線使用」。',
      '關閉網路，或在開發者工具 Network 勾選 Offline。',
      '按 F5 重新整理，以任意工具處理一份 PDF；斷網仍能完成下載，即代表全程本機運算。',
    ],
    clearCacheBtn: '清除離線快取',
    cacheNote: '離線套件存於瀏覽器快取，不會存到「下載」資料夾；清除瀏覽器資料後需重新準備。',
    unsupportedBtn: '此瀏覽器不支援離線快取',
    unsupportedMeta: '您仍可使用離線版 ZIP 在本機伺服器執行。',
    ocrReadyBtn: 'OCR 語言包已離線',
    ocrAddBtn: (sizeText: string) => `額外下載 OCR 語言包（約 ${sizeText}）`,
    ocrDownloadingBtn: (done: number, total: number | string) =>
      `下載 OCR 語言包中（${done}/${total}）`,
    coreDownloadingBtn: (done: number, total: number | string) =>
      `下載離線套件中（${done}/${total}）`,
    metaFetchingManifest: '正在取得離線資源清單...',
    metaReadyBoth: '基礎與 OCR 離線套件皆已就緒。',
    metaReadyCore: '基礎離線套件已就緒。',
    metaUpdateAvailable: '有新版離線套件待更新，請點選按鈕更新快取。',
    metaNotCached: (sizeHint: string) => `尚未下載離線套件${sizeHint}。`,
    metaError: (err: string) => `離線快取發生錯誤：${err}`,
    advancedSummary: '進階驗證：查看 F12 網路紀錄與 CSP 安全標頭',
    networkHeading: '檢查開發者工具的網路紀錄',
    networkSteps: [
      '按 F12（macOS：Option + Command + I）開啟開發者工具，切至「Network」。',
      '勾選「Preserve log」、選「All」並清空紀錄。',
      '執行任意 PDF 工具後，應僅有同網域靜態資源或零請求，無 POST／PUT 上傳或外部連線。',
    ],
    cspHeading: '檢視 Content-Security-Policy 安全標頭',
    cspIntro: '在 Network 分頁點選任一本站檔案，於 Response Headers 可確認套用的嚴格政策：',
    storageSummary: '了解離線與儲存機制',
    storageItems: [
      {
        label: '檔案位置',
        text: '上傳的 PDF、密碼與編輯內容僅暫存於分頁記憶體，關閉分頁即清除，不寫入硬碟。',
      },
      {
        label: '離線套件為何保留',
        text: '主動下載後，程式、字型與引擎會存於瀏覽器快取區，供斷網重開使用，不會存進「下載」資料夾。',
      },
      {
        label: '何時清除',
        text: '可隨時點選本頁「清除離線快取」移除；無痕模式關閉、空間不足或 Safari 逾 7 天未造訪時亦會自動清除。',
      },
    ],
  },

  // =========================================================================
  // 5. 共用元件文案（工具外殼、上傳區、進度列、警告橫幅、下載面板）
  // =========================================================================
  common: {
    backHome: '返回工具首頁',
    changeFile: '更換檔案',
    clearList: '清空清單',
    prevPage: '上一頁',
    nextPage: '下一頁',
    showPassword: '顯示',
    hidePassword: '隱藏',
    progressPreparing: '準備中...',
    progressWorking: '處理中...',
    defaultSteps: ['1. 選擇檔案', '2. 預覽與設定', '3. 執行處理', '4. 下載檔案'] as [
      string,
      string,
      string,
      string,
    ],
    alertSuggestionPrefix: '建議做法：',
    alertDismissAria: '關閉訊息',
    dropzone: {
      ariaLabel: '選擇或拖曳 PDF 檔案',
      title: '拖曳 PDF 檔案到這裡，或點選下方按鈕',
      subtitle: '僅於瀏覽器本機處理，不上傳伺服器',
      buttonText: '選擇 PDF 檔案',
    },
    downloadPanel: {
      badge: '處理完成',
      titlePdf: 'PDF 已在本機完成',
      titleZip: 'ZIP 壓縮檔已在本機完成',
      titleJpg: 'JPG 圖片已在本機完成',
      filenameLabel: '下載檔名（可修改，支援中文）',
      downloadPdfBtn: '下載 PDF',
      downloadZipBtn: '下載 ZIP 壓縮檔',
      downloadJpgBtn: '下載 JPG 圖片',
      resetBtn: '繼續處理其他檔案',
      singleImgPreviewLabel: '輸出圖片預覽',
      singleImgPreviewAlt: '轉換後的 JPG 預覽',
    },
  },

  // =========================================================================
  // 6. 共用白話錯誤與檔案警告訊息（src/lib/pdf-validation.ts）
  // =========================================================================
  errors: {
    defaultFileLabel: '這個檔案',
    encrypted: {
      title: '檔案已加密保護',
      message: (label: string) => `${label}設有開啟密碼或加密保護，目前無法直接處理。`,
      suggestion: '請先使用本工具的「解除密碼」移除密碼保護，再重新加入。',
    },
    memoryLimit: {
      title: '瀏覽器記憶體不足',
      message: (label: string) => `處理${label}時超出瀏覽器可用記憶體上限。`,
      suggestion: '請先關閉其他佔用記憶體的分頁，或分批處理後再合併。',
    },
    corrupted: {
      title: 'PDF 檔案已損壞或格式異常',
      message: (label: string) => `${label}內部結構不完整或已損毀，無法正常讀取頁面。`,
      suggestion: '請確認能否用 PDF 閱讀器開啟，或先使用「修復 PDF」重建結構。',
    },
    notAPdf: {
      title: '這不是有效的 PDF 檔案',
      message: (fileName: string) => `「${fileName}」的內容開頭不是 PDF 格式。`,
      suggestion: '請選擇正確的 PDF 檔案。',
    },
    unknown: {
      title: '無法處理此檔案',
      message: (label: string) => `讀取${label}時發生未預期的錯誤。`,
      suggestion: '請確認檔案未損毀且未受保護，或重新選檔再試。',
    },
    largeFileWarningTitle: '檔案體積較大',
    largeTotalWarningTitle: '總檔案大小較大',
  },

  // =========================================================================
  // 7. 各工具頁面文案（依分類分組）
  // =========================================================================
  tools: {
    // --- 頁面操作 ---
    merge: {
      title: '合併 PDF',
      description: '將多份 PDF 調整順序後合併為單一檔案，保留原始版面與旋轉角度，全程本機完成。',
      steps: ['1. 選擇檔案', '2. 預覽與排序', '3. 執行合併', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳多份 PDF 到這裡，或點選按鈕選擇',
        subtitle: '可多選或分次追加；支援中文檔名與已旋轉頁面',
        buttonText: '選擇 PDF 檔案',
      },
      addMoreBtn: '＋ 加入更多檔案',
      outputNameLabel: '輸出檔名（支援中文）',
      outputNamePlaceholder: '例如：合約與附件_合併.pdf',
      runBtn: '開始合併 PDF',
      needMoreHint: '請再加入至少 1 個 PDF 才能合併。',
      reorderHint: '可拖曳項目或用上下箭頭調整順序。',
    },

    split: {
      title: '拆分 PDF',
      description: '依頁碼範圍拆分 PDF，多份結果自動打包為 ZIP。',
      steps: ['1. 選擇檔案', '2. 設定拆分範圍', '3. 執行拆分', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡，或點選按鈕選擇',
        subtitle: '支援自訂頁碼範圍、每頁獨立拆分或固定頁數切分',
        buttonText: '選擇 PDF 檔案',
      },
      modeRanges: '依頁碼範圍',
      modeEveryPage: '每頁拆成一檔',
      modeEveryN: '每 N 頁拆成一檔',
      rangeLabel: '頁碼範圍（以逗號或換行分隔，例：1-2, 3-5）',
      rangePlaceholder: '例如：1-2, 3-4',
      everyNLabel: '每份包含頁數',
      runBtn: '開始拆分 PDF',
      invalidRangeTitle: '拆分範圍設定不正確',
      invalidRangeFallback: '請確認已輸入有效的頁碼範圍。',
    },

    organize: {
      title: '整理頁面',
      description: '拖曳縮圖排序、刪除頁面，或插入其他 PDF 的頁面。',
      steps: ['1. 選擇檔案', '2. 排序、刪除與插入', '3. 重組輸出', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡開始整理頁面',
        subtitle: '可拖曳縮圖排序、刪除，或插入其他 PDF 頁面',
        buttonText: '選擇主 PDF 檔案',
      },
      insertBtn: '插入其他 PDF 頁面',
      resetFileBtn: '重新選檔',
      tip: '可拖曳縮圖排序，或點卡片下方的左移／右移／刪除。',
      emptyText: '頁面已全數刪除，請插入其他 PDF 或重新選檔。',
      runBtn: '儲存整理後的 PDF',
    },

    rotate: {
      title: '旋轉頁面',
      description: '單頁或整份旋轉 PDF，依原方向累加角度並即時預覽。',
      steps: ['1. 選擇檔案', '2. 調整旋轉角度', '3. 儲存變更', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡調整頁面方向',
        subtitle: '支援單頁順／逆時針 90°，或一次旋轉全部頁面',
        buttonText: '選擇 PDF 檔案',
      },
      allLeftBtn: ' 全部左轉 90°',
      allRightBtn: ' 全部右轉 90°',
      all180Btn: '全部轉 180°',
      resetAllBtn: '重設角度',
      runBtn: '套用旋轉並儲存 PDF',
    },

    crop: {
      title: '裁剪頁面',
      description: '調整頁面可見邊界並即時預覽裁剪範圍。',
      steps: ['1. 選擇檔案', '2. 設定裁剪邊距', '3. 套用裁剪', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      warning: {
        title: '重要提醒：裁剪只是隱藏，內容仍在檔案裡',
        message: '裁剪僅修改可視邊界，被裁掉的文字與圖片仍在檔案內，其他人仍可還原或抽取。',
        suggestion: '請勿用裁剪遮蔽個資或機密；需徹底移除請改用「標記密文」。',
      },
      dropzone: {
        title: '拖曳一份 PDF 到這裡設定裁剪範圍',
        subtitle: '支援 %、mm、pt 單位，並對應已旋轉頁面',
        buttonText: '選擇 PDF 檔案',
      },
      previewTitle: '即時裁剪預覽（陰影區將被隱藏）',
      unitLabel: '邊距單位',
      scopeLabel: '套用頁面範圍',
      thumbHeading: '點選頁面切換上方預覽：',
      runBtn: '套用裁剪並儲存 PDF',
    },

    pageNumbers: {
      title: '加上頁碼',
      description: '自訂頁碼位置、格式與起始編號，支援繁體中文並保留原方向。',
      steps: ['1. 選擇檔案', '2. 設定頁碼樣式', '3. 寫入頁碼', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡加上頁碼',
        subtitle: '含中文自動載入思源黑體，純數字免額外字型',
        buttonText: '選擇 PDF 檔案',
      },
      previewTitle: '頁碼位置示意預覽',
      positionLabel: '頁碼位置',
      presetLabel: '常用格式',
      templateLabel: '頁碼模板（{n} 頁號、{total} 總頁、{roc_date} 民國年、{date} 西元年）',
      startNumberLabel: '起始號碼',
      fromPageLabel: '從第幾頁開始標示（跳過封面可填 2）',
      fontSizeLabel: '字體大小（pt）',
      colorLabel: '文字顏色',
      runBtn: '加上頁碼並儲存 PDF',
    },

    watermark: {
      title: '加上浮水印',
      description: '疊加文字或圖片浮水印，支援繁體中文，可調透明度、角度與平鋪方式。',
      steps: ['1. 選擇檔案', '2. 設定浮水印', '3. 疊加處理', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡加上浮水印',
        subtitle: '支援文字與 PNG／JPG 圖片，全程本機完成',
        buttonText: '選擇 PDF 檔案',
      },
      previewTitle: '首頁浮水印即時預覽',
      textModeBtn: '文字浮水印',
      imageModeBtn: '圖片浮水印',
      defaultText: '僅供內部審閱',
      textLabel: '浮水印文字（支援繁體中文）',
      insertDateBtn: '插入今日日期',
      runBtn: '加上浮水印並儲存 PDF',
      emptyTextTitle: '尚未輸入浮水印文字',
      emptyTextMessage: '請先輸入要疊加的文字內容。',
      emptyTextSuggestion: '例如輸入「僅供內部審閱」。',
      emptyImageTitle: '尚未選擇浮水印圖片',
      emptyImageMessage: '請先上傳 PNG 或 JPG 圖片作為浮水印。',
      emptyImageSuggestion: '點選上方「選擇浮水印圖片」上傳。',
    },

    // --- 轉換與填寫 ---
    imagesToPdf: {
      title: 'JPG / PNG 轉 PDF',
      description: '將多張 JPG／PNG／WebP 組合成 PDF；自動依 EXIF 校正直拍方向，可調順序、紙張與邊距。',
      steps: ['1. 選擇圖片', '2. 排序與版面設定', '3. 產生 PDF', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳多張 JPG／PNG／WebP 到這裡',
        subtitle: '自動依 EXIF 校正方向；可分批追加與排序',
        buttonText: '選擇圖片檔案',
      },
      addMoreBtn: '＋ 加入更多圖片',
      pageSizeLabel: '紙張大小',
      orientationLabel: '頁面方向',
      marginLabel: '頁面邊距',
      runBtn: '轉成 PDF',
    },

    pdfToJpg: {
      title: 'PDF 轉 JPG',
      description: '將 PDF 轉存為 JPG 並自動填白底；單頁直接下載，多頁打包為 ZIP。',
      steps: ['1. 選擇檔案', '2. 設定解析度與頁碼', '3. 逐頁轉圖', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡轉為 JPG',
        subtitle: '可選 96 / 150 / 300 DPI 與品質，支援頁碼範圍',
        buttonText: '選擇 PDF 檔案',
      },
      previewTitle: '第 1 頁預覽',
      dpiLabel: '輸出解析度（DPI）',
      scopeLabel: '轉換頁面範圍',
      runBtn: '開始轉成 JPG',
    },

    sign: {
      title: '簽名 PDF',
      description: '手寫或上傳簽名圖檔，拖曳移動與縮放，支援多組簽名與已旋轉頁面。',
      steps: ['1. 選擇檔案', '2. 建立並放置簽名', '3. 寫入簽名', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      disclaimer: {
        title: '重要聲明：這不是數位憑證簽章',
        message: '本工具僅將手寫或圖片簽名疊加於頁面，不含憑證機構（CA）數位憑證或加密防竄改驗證。',
        suggestion: '若文件要求具備法律效力的數位憑證簽章，請使用主管機關或專業簽章系統。',
      },
      dropzone: {
        title: '拖曳一份 PDF 到這裡加上簽名',
        subtitle: '按需渲染預覽頁，大檔也能快速開啟；支援已旋轉頁面',
        buttonText: '選擇 PDF 檔案',
      },
      tabDraw: '手寫簽名',
      tabUpload: '上傳簽名圖片',
    },

    fillForm: {
      title: '填寫表單',
      description: '填寫 PDF 既有表單欄位，支援繁體中文嵌入與固定為不可編輯。',
      steps: ['1. 選擇表單 PDF', '2. 填寫欄位並預覽', '3. 寫入表單', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳含表單欄位的 PDF 到這裡',
        subtitle: '含中文自動載入思源黑體，確保其他閱讀器正常顯示',
        buttonText: '選擇 PDF 表單',
      },
      flattenLabel: '固定為不可編輯',
      flattenHint: '勾選後內容會寫入頁面，輸出後無法再編輯。',
      previewTitle: '表單頁面參考預覽',
      runBtn: '儲存填寫後的 PDF',
    },

    scan: {
      title: '掃描為 PDF',
      description: '使用本機相機連續拍照成 PDF（不做透視校正）；也可直接選取照片。',
      steps: ['1. 拍攝或選取照片', '2. 調整順序與版面', '3. 產生 PDF', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      modeOriginal: '原圖',
      modeBw: '黑白（高對比）',
      startCamBtn: ' 開啟相機拍照',
      stopCamBtn: '關閉相機',
      pickPhotoBtn: '從相簿／本機選取照片',
      snapBtn: '拍攝這一頁',
      scanHint: '將文件放在明亮平坦處，對齊後按「拍攝這一頁」（不做透視校正）。',
      clearShotsBtn: '清空已拍頁面',
      pageSizeLabel: '輸出紙張大小',
      runBtn: '匯出掃描 PDF',
    },

    // --- 生活辦件 ---
    idCopy: {
      title: '證件影本',
      description: '正反面證件依標準比例排於 A4，加註用途浮水印並預設轉圖防移除。',
      steps: ['1. 匯入證件', '2. 旋轉裁切與浮水印', '3. 產生 A4 影本', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      frontLabel: '證件正面',
      backLabel: '證件反面（選填）',
      pickImageBtn: '選擇圖片',
      replaceImageBtn: '更換圖片',
      rotLeftBtn: '左轉',
      rotRightBtn: '右轉',
      resetCropBtn: '重設裁切',
      removeBtn: '移除',
      sideHint: '支援 JPG／PNG／WebP，自動校正方向；拖曳可裁切背景。',
      previewTitle: 'A4 證件影本即時預覽',
      scaleLabel: '證件尺寸比例',
      scale1Btn: '實體大小 1:1（預設）',
      scale13Btn: '放大 1.3 倍',
      scaleCustomBtn: '自訂',
      watermarkLabel: '用途浮水印',
      watermarkDefault: '僅供＿＿＿＿使用',
      watermarkPresets: ['租屋簽約', '辦理門號', '求職應徵', '開戶申請'] as const,
      dateCheckLabel: '附加當日日期',
      flattenLabel: '合併為圖片輸出（防移除浮水印）',
      flattenHint: '轉為高解析影像並清除中繼資料，防直接刪除浮水印；仍無法防範修圖竄改。',
      runBtn: '產生 A4 證件影本 PDF',
    },

    packet: {
      title: '送件包整理',
      description: '混放 PDF 與圖片排序、旋轉或刪除，統一 A4 並可壓縮至指定大小。',
      steps: ['1. 混放檔案', '2. 排序與調整', '3. 整理輸出', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳 PDF 與圖片到這裡混合整理',
        subtitle: '可混放證件、存摺照片與證明 PDF，支援後續追加',
        buttonText: '選擇 PDF 或圖片',
      },
      addMoreBtn: '追加檔案',
      emptyText: '清單目前為空，請拖曳或選擇 PDF／圖片。',
      paperLabel: '頁面尺寸',
      paperA4Btn: '統一轉為 A4（預設）',
      paperOrigBtn: '保留原尺寸',
      filenameLabel: '輸出檔名',
      filenameDefault: '送件資料包',
      insertRocDateBtn: '插入民國年日期',
      compressCheckLabel: '壓縮至指定大小（保留文字）',
      runBtn: '整理並匯出送件包 PDF',
      unsupportedFileTitle: '不支援的檔案格式',
      unsupportedFileSuggestion: '已略過此檔，請選擇 PDF 或常見圖片格式。',
    },

    nup: {
      title: '省紙排版',
      description: '以 2 合 1 或 4 合 1 等比拼版至 A4／Letter，適合日常與超商省紙列印。',
      steps: ['1. 選擇檔案', '2. 選擇格數與版面', '3. 拼版處理', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳多頁 PDF 到這裡進行拼版',
        subtitle: '維持長寬比等比縮放，正確處理直橫混排與空白格',
        buttonText: '選擇 PDF 檔案',
      },
      previewTitle: '第 1 張拼版預覽',
      perSheetLabel: '每張格數',
      per2Btn: '2 合 1（預設）',
      per4Btn: '4 合 1',
      paperSizeLabel: '紙張大小',
      orientationLabel: '紙張方向',
      marginLabel: '邊距與間距',
      borderCheckLabel: '加上細灰邊框',
      runBtn: '產生省紙排版 PDF',
    },

    // --- 檔案處理 ---
    protect: {
      title: '加密保護',
      description: '使用 QPDF 在本機為 PDF 加上 AES-256 密碼保護。',
      steps: ['1. 選擇檔案', '2. 設定開啟密碼', '3. 本機加密', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      notice: {
        title: '密碼僅在本機加密、不會上傳，忘記密碼將無法找回',
        message: '採用 AES-256 加密；忘記開啟密碼將無法還原，請妥善保存。',
      },
      dropzone: {
        title: '拖曳一份 PDF 到這裡設定密碼保護',
        subtitle: '採用 AES-256 加密，所有處理皆於本機完成',
        buttonText: '選擇 PDF 檔案',
      },
      passwordLabel: '開啟密碼',
      passwordPlaceholder: '請輸入開啟密碼',
      confirmLabel: '確認開啟密碼',
      confirmPlaceholder: '請再次輸入開啟密碼',
      advancedSummary: '進階權限設定（選填）',
      ownerLabel: '擁有者密碼（留空則與開啟密碼相同）',
      ownerPlaceholder: '選填：用於變更權限的管理密碼',
      allowPrint: '允許列印文件',
      allowCopy: '允許複製文字與圖片',
      allowModify: '允許修改與註解文件',
      runBtn: '以 AES-256 加密 PDF',
      emptyPwdTitle: '尚未輸入開啟密碼',
      emptyPwdMessage: '請先輸入您要設定的開啟密碼。',
      emptyPwdSuggestion: '建議使用 8 碼以上英數密碼。',
      mismatchTitle: '兩次輸入的密碼不一致',
      mismatchMessage: '「開啟密碼」與「確認開啟密碼」內容不同。',
      mismatchSuggestion: '可點「顯示」核對後再加密。',
    },

    unlock: {
      title: '解除密碼',
      description: '輸入已知密碼移除加密，輸出無密碼 PDF 供閱讀或編輯。',
      steps: ['1. 選擇加密檔', '2. 輸入已知密碼', '3. 本機解鎖', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      notice: {
        title: '僅支援您已知密碼的檔案，不做任何密碼破解',
        message: '密碼僅於本機交給 QPDF 解密，不上傳外部伺服器。',
      },
      dropzone: {
        title: '拖曳受密碼保護的 PDF 到這裡',
        subtitle: '輸入正確密碼後即可移除加密保護',
        buttonText: '選擇加密 PDF 檔案',
      },
      passwordLabel: '請輸入此 PDF 的密碼（若僅有權限限制可留空直接解鎖）',
      passwordPlaceholder: '輸入開啟密碼或擁有者密碼',
      runBtn: '解除密碼並儲存 PDF',
    },

    repair: {
      title: '修復 PDF',
      description: '透過 QPDF 重建受損的交叉參照表與頁面結構；無法修復會直接說明，不輸出假檔。',
      steps: ['1. 選擇受損檔', '2. 確認檔案', '3. 嘗試修復', '4. 預覽與下載'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳無法正常開啟或結構異常的 PDF 到這裡',
        subtitle: '可處理交叉參照表錯位、尾端缺漏 %%EOF 或輕微毀損',
        buttonText: '選擇受損 PDF 檔案',
      },
      hint: '點擊後將於背景掃描重建結構，並驗證輸出檔可正常開啟。',
      runBtn: '開始嘗試修復 PDF',
    },

    compress: {
      title: '壓縮檔案',
      description: '縮小 PDF 並顯示前後大小；預設保留可選取文字，未變小則保留原檔。',
      steps: ['1. 選擇檔案', '2. 選擇壓縮方式', '3. 執行壓縮', '4. 比對與下載'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡進行壓縮',
        subtitle: '未經您主動勾選，絕不把整頁文字轉成圖片',
        buttonText: '選擇 PDF 檔案',
      },
      modeLabel: '壓縮模式',
      normalBtn: '普通（無損結構壓縮）',
      strongBtn: '強力（保留文字 + 壓縮圖片）',
      targetBtn: '指定目標大小',
      normalDesc: '以 QPDF 壓縮結構並移除冗餘資源，保留原畫質與文字。',
      strongDesc: '除結構壓縮外，適度重壓內嵌圖片，同時保留可選取文字。',
      targetDesc: '自動調整內嵌圖片品質與解析度逼近目標大小，優先保留文字。',
      rasterLabel: '改用整頁影像重壓（體積更小，但文字將無法選取）',
      rasterHint: '預設關閉；僅建議純掃描檔或無法達標時勾選。',
      runBtn: '開始壓縮 PDF',
    },

    // --- 進階功能 ---
    edit: {
      title: '編輯 PDF',
      description: '疊加繁體中文文字、圖片、圖形與螢光標記，不修改原有文字，支援已旋轉頁面。',
      steps: ['1. 選擇檔案', '2. 新增與調整標註', '3. 寫入 PDF', '4. 下載檔案'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳一份 PDF 到這裡進行標註編輯',
        subtitle: '按需渲染預覽頁，大檔也能快速開啟；中文字型按需載入',
        buttonText: '選擇 PDF 檔案',
      },
      toolSectionLabel: '選擇標註工具',
      textLabel: '標註文字（支援繁體中文）',
      textDefault: '審核通過',
      textPlaceholder: '輸入要疊加的文字內容...',
      fontSizeLabel: '字級大小（pt）',
      addTextBtn: '插入文字到目前頁',
      imageLabel: '插入圖片（PNG / JPG）',
    },

    redact: {
      title: '標記密文',
      description: '框選區域後以 200 DPI 影像重建頁面，徹底移除原文字、中繼資料、附件、書籤與註解。',
      steps: ['1. 選擇檔案', '2. 框選遮蔽區', '3. 影像重建 PDF', '4. 下載並確認'] as [
        string,
        string,
        string,
        string,
      ],
      warning: {
        title: '安全提醒：下載前請務必開啟檔案自行確認遮蔽結果',
        message: '標記頁會轉為 200 DPI 影像重建，不殘留原文字與物件，並清除中繼資料、附件、書籤與註解。',
        suggestion: '下載後與分享前，請務必逐頁檢查遮蔽範圍是否完整。',
      },
      dropzone: {
        title: '拖曳一份 PDF 到這裡標記密文',
        subtitle: '全程本機處理，絕不上傳；支援已旋轉頁面與大檔預覽',
        buttonText: '選擇 PDF 檔案',
      },
      guideText: '在右側預覽拖曳即可畫出遮蔽黑框；點選黑框可移動，拖右下角調整大小。',
      piiTitle: '個資自動偵測建議',
      scanPiiBtn: '掃描常見個資',
      applyPiiBtn: '套用勾選項目為遮蔽黑框',
      allPagesLabel: '整份所有頁面一併轉為影像（最高隱私保護）',
      listTitle: '已標記的密文遮蔽框',
      clearPageBtn: '清除本頁黑框',
      cleanTitle: '自動清除項目',
      cleanDesc: '重建時自動清除中繼資料、附件、書籤、註解與表單欄位。',
      stageHint: '空白處拖曳新增黑框；點選可移動，拖右下角可縮放。',
      runBtn: '永久遮蔽並重建 PDF',
    },

    compare: {
      title: '比較 PDF',
      description: '比對原版與修改版 PDF 的文字異動與像素差異，並標示頁數增減。',
      steps: ['1. 載入兩份檔案', '2. 選擇比對模式', '3. 檢視差異', '4. 完成校對'] as [
        string,
        string,
        string,
        string,
      ],
      labelA: '原版 PDF（A）',
      statusEmptyA: '尚未選擇原版檔案',
      dropA: {
        title: '選擇原版 PDF',
        subtitle: '拖曳或點選基準版本',
        buttonText: '選擇原版 PDF',
      },
      labelB: '修改版 PDF（B）',
      statusEmptyB: '尚未選擇修改版檔案',
      dropB: {
        title: '選擇修改版 PDF',
        subtitle: '拖曳或點選待比對版本',
        buttonText: '選擇修改版 PDF',
      },
      modeText: '文字差異',
      modeVisual: '畫面差異',
      visualOverlay: '差異疊圖',
      visualSide: '並排檢視',
    },

    toMarkdown: {
      title: 'PDF 轉 Markdown',
      description: '依字級與行距推斷標題、清單與簡易表格，支援預覽、複製與下載 .md。',
      steps: ['1. 選擇檔案', '2. 抽取文字結構', '3. 檢視與預覽', '4. 複製或下載'] as [
        string,
        string,
        string,
        string,
      ],
      caveat: {
        title: '格式轉換說明',
        message: '複雜版面、跨欄表格或公式可能不準，建議先檢視原始碼或預覽確認。',
      },
      dropzone: {
        title: '拖曳一份 PDF 到這裡轉為 Markdown',
        subtitle: '辨識標題、段落、清單與簡易表格；掃描檔會自動提醒',
        buttonText: '選擇 PDF 檔案',
      },
      copyBtn: '一鍵複製',
      downloadBtn: ' 下載 .md 檔',
      tabSource: 'Markdown 原始碼',
      tabPreview: '簡易預覽',
      scannedAlert: {
        title: '幾乎無法抽取到文字內容',
        message: '此檔可能是掃描圖片，請改用 OCR 工具處理。',
        suggestion: '可改用「OCR 文字辨識」辨識繁中與英文，輸出可搜尋 PDF 或純文字。',
      },
    },

    ocr: {
      title: 'OCR 文字辨識',
      description: '辨識掃描 PDF 中的繁體中文與英文，輸出雙層可搜尋 PDF 與純文字。',
      steps: ['1. 選擇檔案', '2. 語言與頁碼', '3. 逐頁辨識', '4. 下載結果'] as [
        string,
        string,
        string,
        string,
      ],
      dropzone: {
        title: '拖曳或選擇 PDF 檔案',
        subtitle: '本機執行 OCR，檔案不上傳',
        buttonText: '選擇 PDF 檔案',
      },
      langLabel: '辨識語言',
      rangeLabel: '頁碼範圍',
      rangePlaceholder: '留空為全部頁（例：1-3, 5）',
      runBtn: '開始辨識',
    },
  },
} as const;
