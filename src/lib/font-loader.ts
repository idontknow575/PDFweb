let cachedNotoFontBytes: Uint8Array | null = null;
let inflightPromise: Promise<Uint8Array> | null = null;

/**
 * 判斷文字是否包含 WinAnsi 以外字元（例如繁體中文、全形標點等），決定是否需要按需載入思源黑體
 */
export function needsUnicodeFont(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return true;
    }
  }
  return false;
}

/**
 * 按需載入本站自託管的思源黑體（NotoSansTC-Regular.otf），載入一次後快取於記憶體
 */
export async function loadNotoSansTcFont(fontUrl: string): Promise<Uint8Array> {
  if (cachedNotoFontBytes) {
    return cachedNotoFontBytes;
  }
  if (!inflightPromise) {
    inflightPromise = fetch(fontUrl)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`無法載入本機中文字型（HTTP ${res.status}）`);
        }
        const buf = await res.arrayBuffer();
        cachedNotoFontBytes = new Uint8Array(buf);
        return cachedNotoFontBytes;
      })
      .finally(() => {
        inflightPromise = null;
      });
  }
  return inflightPromise;
}
