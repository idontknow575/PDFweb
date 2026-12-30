import { mergePdfFiles } from '../lib/merge-pdf';
import { expandPageNumberTemplate } from '../lib/date-format';
import { loadNotoSansTcFont, needsUnicodeFont } from '../lib/font-loader';
import {
  addPageNumbers,
  addWatermark,
  cropPdf,
  organizePdf,
  rotatePdf,
  splitPdf,
  type CropOptions,
  type OrganizePlanItem,
  type OrganizeSource,
  type PageNumberOptions,
  type SplitGroupInput,
  type WatermarkOptions,
} from '../lib/page-ops';
import {
  fillFormPdf,
  formUpdatesNeedUnicodeFont,
  imagesToPdf,
  inspectFormFields,
  signPdf,
  signPlacementsNeedUnicodeFont,
  type FormFieldUpdate,
  type ImagesToPdfOptions,
  type ImageToPdfInput,
  type SignatureImageAsset,
  type SignaturePlacement,
} from '../lib/stage2-ops';
import {
  applyEditsToPdf,
  buildRedactedPdf,
  editAnnotationsNeedUnicodeFont,
  inspectRedactionHiddenRisks,
  type EditAnnotation,
  type EditImageAsset,
  type RedactedRasterPage,
} from '../lib/stage4-ops';
import {
  buildSearchableOcrPdf,
  ocrPagesNeedUnicodeFont,
  type OcrPageData,
} from '../lib/ocr-ops';
import {
  buildIdCopyPdf,
  buildNupPdf,
  buildPacketPdf,
  idCopyNeedsUnicodeFont,
  type IdCopyPdfOptions,
  type NupOptions,
  type PacketImageSource,
  type PacketPaperMode,
  type PacketPdfSource,
  type PacketPlanItem,
} from '../lib/stage5b-ops';
import { classifyPdfError } from '../lib/pdf-validation';
import { createZipArchive, type ZipFileEntry } from '../lib/zip';
import { PdfAppError, type MergeSourceInput, type PdfErrorCode } from '../types/pdf';

export type PdfWorkerRequest =
  | {
      id: number;
      op: 'merge';
      inputs: MergeSourceInput[];
    }
  | {
      id: number;
      op: 'split';
      input: { name: string; bytes: Uint8Array };
      groups: SplitGroupInput[];
    }
  | {
      id: number;
      op: 'organize';
      sources: OrganizeSource[];
      plan: OrganizePlanItem[];
    }
  | {
      id: number;
      op: 'rotate';
      input: { name: string; bytes: Uint8Array };
      deltaByPageIndex: Record<number, number>;
    }
  | {
      id: number;
      op: 'crop';
      input: { name: string; bytes: Uint8Array };
      options: CropOptions;
    }
  | {
      id: number;
      op: 'page-numbers';
      input: { name: string; bytes: Uint8Array };
      options: Omit<PageNumberOptions, 'fontBytes'>;
      fontUrl: string;
    }
  | {
      id: number;
      op: 'watermark';
      input: { name: string; bytes: Uint8Array };
      options: WatermarkOptions;
      fontUrl: string;
    }
  | {
      id: number;
      op: 'images-to-pdf';
      images: ImageToPdfInput[];
      options: ImagesToPdfOptions;
    }
  | {
      id: number;
      op: 'zip-files';
      entries: ZipFileEntry[];
    }
  | {
      id: number;
      op: 'sign-pdf';
      input: { name: string; bytes: Uint8Array };
      assets: SignatureImageAsset[];
      placements: SignaturePlacement[];
      fontUrl: string;
    }
  | {
      id: number;
      op: 'inspect-form';
      input: { name: string; bytes: Uint8Array };
    }
  | {
      id: number;
      op: 'fill-form';
      input: { name: string; bytes: Uint8Array };
      updates: FormFieldUpdate[];
      flatten: boolean;
      fontUrl: string;
    }
  | {
      id: number;
      op: 'edit-pdf';
      input: { name: string; bytes: Uint8Array };
      annotations: EditAnnotation[];
      assets: EditImageAsset[];
      fontUrl: string;
    }
  | {
      id: number;
      op: 'inspect-redact-risks';
      input: { name: string; bytes: Uint8Array };
    }
  | {
      id: number;
      op: 'redact-pdf';
      input: { name: string; bytes: Uint8Array };
      rasterizedPages: RedactedRasterPage[];
    }
  | {
      id: number;
      op: 'ocr-pdf';
      input: { name: string; bytes: Uint8Array };
      ocrPages: OcrPageData[];
      fontUrl: string;
    }
  | {
      id: number;
      op: 'id-copy';
      options: Omit<IdCopyPdfOptions, 'fontBytes'>;
      fontUrl: string;
    }
  | {
      id: number;
      op: 'packet-pdf';
      pdfSources: PacketPdfSource[];
      imageSources: PacketImageSource[];
      plan: PacketPlanItem[];
      paperMode: PacketPaperMode;
    }
  | {
      id: number;
      op: 'nup-pdf';
      input: { name: string; bytes: Uint8Array };
      options: NupOptions;
    };

export interface SerializedAppError {
  code: PdfErrorCode;
  title: string;
  message: string;
  suggestion: string;
  fileName?: string;
}

export type PdfWorkerResponse =
  | {
      id: number;
      type: 'progress';
      percent: number;
      label: string;
    }
  | {
      id: number;
      type: 'result';
      data: unknown;
    }
  | {
      id: number;
      type: 'error';
      error: SerializedAppError;
    };

function post(msg: PdfWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, { transfer });
}

self.addEventListener('message', async (event: MessageEvent<PdfWorkerRequest>) => {
  const req = event.data;
  const onProgress = (percent: number, label: string) => {
    post({ id: req.id, type: 'progress', percent, label });
  };

  try {
    if (req.op === 'merge') {
      const result = await mergePdfFiles(req.inputs, {
        onProgress: (p) => {
          const label =
            p.phase === 'saving'
              ? p.currentFileName
              : `正在處理第 ${p.currentIndex} / ${p.totalFiles} 個檔案：${p.currentFileName}`;
          onProgress(p.percent, label);
        },
      });
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'split') {
      const result = await splitPdf(req.input, req.groups, (p) =>
        onProgress(p.percent, p.label),
      );
      const transfer: Transferable[] = [];
      if (result.zipBytes) {
        transfer.push(result.zipBytes.buffer);
      } else if (result.files[0]) {
        transfer.push(result.files[0].bytes.buffer);
      }
      const payload = result.isZip
        ? {
            isZip: true,
            zipBytes: result.zipBytes,
            suggestedFileName: result.suggestedFileName,
            totalOutputPages: result.totalOutputPages,
            files: result.files.map((f) => ({
              name: f.name,
              pageCount: f.pageCount,
              label: f.label,
              byteLength: f.bytes.byteLength,
            })),
          }
        : {
            isZip: false,
            singleBytes: result.files[0].bytes,
            suggestedFileName: result.suggestedFileName,
            totalOutputPages: result.totalOutputPages,
            files: result.files.map((f) => ({
              name: f.name,
              pageCount: f.pageCount,
              label: f.label,
              byteLength: f.bytes.byteLength,
            })),
          };
      post({ id: req.id, type: 'result', data: payload }, transfer);
      return;
    }

    if (req.op === 'organize') {
      const result = await organizePdf(req.sources, req.plan, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'rotate') {
      const result = await rotatePdf(req.input, req.deltaByPageIndex, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'crop') {
      const result = await cropPdf(req.input, req.options, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'page-numbers') {
      let fontBytes: Uint8Array | undefined;
      const expandedSample = expandPageNumberTemplate(req.options.format, 1, 1);
      if (needsUnicodeFont(expandedSample)) {
        onProgress(15, '正在按需載入思源黑體中文字型...');
        fontBytes = await loadNotoSansTcFont(req.fontUrl);
      }
      const result = await addPageNumbers(
        req.input,
        { ...req.options, fontBytes },
        (p) => onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'watermark') {
      let opts = req.options;
      if (opts.kind === 'text' && needsUnicodeFont(opts.text)) {
        onProgress(15, '正在按需載入思源黑體中文字型...');
        const fontBytes = await loadNotoSansTcFont(req.fontUrl);
        opts = { ...opts, fontBytes };
      }
      const result = await addWatermark(req.input, opts, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'images-to-pdf') {
      const result = await imagesToPdf(req.images, req.options, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'zip-files') {
      onProgress(60, `正在將 ${req.entries.length} 個檔案打包為 ZIP...`);
      const zipBytes = createZipArchive(req.entries);
      onProgress(100, '打包完成');
      post({ id: req.id, type: 'result', data: { zipBytes } }, [zipBytes.buffer]);
      return;
    }

    if (req.op === 'sign-pdf') {
      let fontBytes: Uint8Array | undefined;
      if (signPlacementsNeedUnicodeFont(req.placements)) {
        onProgress(15, '正在按需載入思源黑體中文字型...');
        fontBytes = await loadNotoSansTcFont(req.fontUrl);
      }
      const result = await signPdf(
        req.input,
        req.assets,
        req.placements,
        (p) => onProgress(p.percent, p.label),
        { fontBytes },
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'inspect-form') {
      const result = await inspectFormFields(req.input);
      post({ id: req.id, type: 'result', data: result });
      return;
    }

    if (req.op === 'fill-form') {
      let fontBytes: Uint8Array | undefined;
      if (formUpdatesNeedUnicodeFont(req.updates)) {
        onProgress(20, '正在按需載入思源黑體中文字型...');
        fontBytes = await loadNotoSansTcFont(req.fontUrl);
      }
      try {
        const result = await fillFormPdf(
          req.input,
          req.updates,
          { flatten: req.flatten, fontBytes },
          (p) => onProgress(p.percent, p.label),
        );
        post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      } catch (err) {
        // 若表單原有欄位含中文但本次未變動該欄位，補載入思源黑體重試一次
        if (!fontBytes && err instanceof PdfAppError && err.title === '缺少中文字型資料') {
          onProgress(25, '偵測到既有欄位含中文，正在按需載入思源黑體...');
          fontBytes = await loadNotoSansTcFont(req.fontUrl);
          const retry = await fillFormPdf(
            req.input,
            req.updates,
            { flatten: req.flatten, fontBytes },
            (p) => onProgress(p.percent, p.label),
          );
          post({ id: req.id, type: 'result', data: retry }, [retry.bytes.buffer]);
        } else {
          throw err;
        }
      }
      return;
    }

    if (req.op === 'edit-pdf') {
      let fontBytes: Uint8Array | undefined;
      if (editAnnotationsNeedUnicodeFont(req.annotations)) {
        onProgress(18, '正在按需載入思源黑體中文字型...');
        fontBytes = await loadNotoSansTcFont(req.fontUrl);
      }
      const result = await applyEditsToPdf(
        req.input,
        req.annotations,
        req.assets,
        { fontBytes },
        (p) => onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'inspect-redact-risks') {
      const result = await inspectRedactionHiddenRisks(req.input);
      post({ id: req.id, type: 'result', data: result });
      return;
    }

    if (req.op === 'redact-pdf') {
      const result = await buildRedactedPdf(req.input, req.rasterizedPages, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'ocr-pdf') {
      let fontBytes: Uint8Array | undefined;
      if (ocrPagesNeedUnicodeFont(req.ocrPages)) {
        onProgress(18, '正在按需載入思源黑體中文字型...');
        fontBytes = await loadNotoSansTcFont(req.fontUrl);
      }
      const result = await buildSearchableOcrPdf(
        req.input,
        req.ocrPages,
        { fontBytes },
        (p) => onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'id-copy') {
      let fontBytes: Uint8Array | undefined;
      if (idCopyNeedsUnicodeFont(req.options)) {
        onProgress(18, '正在按需載入思源黑體中文字型...');
        fontBytes = await loadNotoSansTcFont(req.fontUrl);
      }
      const result = await buildIdCopyPdf({ ...req.options, fontBytes }, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'packet-pdf') {
      const result = await buildPacketPdf(
        req.pdfSources,
        req.imageSources,
        req.plan,
        req.paperMode,
        (p) => onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }

    if (req.op === 'nup-pdf') {
      const result = await buildNupPdf(req.input, req.options, (p) =>
        onProgress(p.percent, p.label),
      );
      post({ id: req.id, type: 'result', data: result }, [result.bytes.buffer]);
      return;
    }
  } catch (err) {
    const appErr = err instanceof PdfAppError ? err : classifyPdfError(err);
    post({
      id: req.id,
      type: 'error',
      error: {
        code: appErr.code,
        title: appErr.title,
        message: appErr.message,
        suggestion: appErr.suggestion,
        fileName: appErr.fileName,
      },
    });
  }
});
