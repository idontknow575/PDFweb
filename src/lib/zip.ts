import { zipSync, type Zippable } from 'fflate';

export interface ZipFileEntry {
  name: string;
  bytes: Uint8Array;
}

/**
 * 使用 fflate (MIT) 在瀏覽器或 Web Worker 內建立標準 ZIP 檔（支援 UTF-8 中文檔名）
 */
export function createZipArchive(entries: ZipFileEntry[]): Uint8Array {
  const input: Zippable = {};
  const usedNames = new Set<string>();

  for (const entry of entries) {
    let uniqueName = entry.name;
    let counter = 2;
    while (usedNames.has(uniqueName)) {
      const dot = entry.name.lastIndexOf('.');
      if (dot > 0) {
        uniqueName = `${entry.name.slice(0, dot)}_${counter}${entry.name.slice(dot)}`;
      } else {
        uniqueName = `${entry.name}_${counter}`;
      }
      counter += 1;
    }
    usedNames.add(uniqueName);
    // PDF 本身大多已壓縮，使用 level 1 兼顧速度與體積
    input[uniqueName] = [entry.bytes, { level: 1 }];
  }

  return zipSync(input);
}
