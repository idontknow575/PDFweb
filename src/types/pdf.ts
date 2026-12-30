export type PdfErrorCode =
  | 'NOT_A_PDF'
  | 'CORRUPTED_PDF'
  | 'ENCRYPTED_PDF'
  | 'MEMORY_LIMIT'
  | 'EMPTY_INPUT'
  | 'UNKNOWN_ERROR';

export class PdfAppError extends Error {
  readonly code: PdfErrorCode;
  readonly title: string;
  readonly suggestion: string;
  readonly fileName?: string;

  constructor(params: {
    code: PdfErrorCode;
    title: string;
    message: string;
    suggestion: string;
    fileName?: string;
    cause?: unknown;
  }) {
    super(params.message, { cause: params.cause });
    this.name = 'PdfAppError';
    this.code = params.code;
    this.title = params.title;
    this.suggestion = params.suggestion;
    this.fileName = params.fileName;
  }
}

export type ToolStatus = 'ready' | 'planned';

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  route: string;
  category: ToolCategoryId;
  icon: string;
  status: ToolStatus;
  stageLabel: string;
}

export type ToolCategoryId = 'life' | 'pages' | 'convert' | 'file' | 'advanced';

export interface ToolCategory {
  id: ToolCategoryId;
  name: string;
  subtitle: string;
}

export interface OfflineState {
  supported: boolean;
  ready: boolean;
  updateAvailable: boolean;
  caching: boolean;
  completed: number;
  total: number;
  cachedBytes: number;
  totalBytes: number;
  ocrReady: boolean;
  ocrCaching: boolean;
  ocrCompleted: number;
  ocrTotal: number;
  ocrBytes: number;
  version: string | null;
  error: string | null;
}

export interface MergeSourceInput {
  name: string;
  bytes: Uint8Array;
}

export interface MergeProgress {
  phase: 'reading' | 'merging' | 'saving';
  currentIndex: number;
  totalFiles: number;
  currentFileName: string;
  percent: number;
}

export interface MergePdfResult {
  bytes: Uint8Array;
  pageCount: number;
  sourceCount: number;
  rotatedPageCount: number;
}
