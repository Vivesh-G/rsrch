export type DocType = 'pdf' | 'latex';
export type AiPersona = 'academic' | 'concise' | 'pedagogical';
export type ChatRole = 'user' | 'assistant';
export type LatexEngineKind = 'pdflatex' | 'xelatex' | 'lualatex';

export interface Workspace {
  id: string;
  name: string;
  expanded: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceWithDocs extends Workspace {
  docs: DocumentRecord[];
}

export interface DocumentRecord {
  id: string;
  workspaceId: string;
  name: string;
  docType: DocType;
  tag: string;
  noteTitle: string | null;
  pageCount: number;
  sizeBytes: number;
  chunksIndexed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PdfBlobRecord {
  docId: string;
  blob: Blob;
  mimeType: string;
  updatedAt: string;
}

export interface NoteRecord {
  docId: string;
  content: string;
  updatedAt: string;
}

export interface AssetRecord {
  /** Composite key: `${workspaceId}/${relativePath}` */
  key: string;
  workspaceId: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  data: Uint8Array;
  updatedAt: string;
}

export interface DocumentChunk {
  id: string;
  docId: string;
  workspaceId: string;
  chunkIndex: number;
  page: number;
  section: string | null;
  text: string;
}

export interface ChatSession {
  id: string;
  title: string;
  originDocId: string | null;
  originTitle: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  role: ChatRole;
  content: string;
  citedPages: number[];
  codePatch?: string | null;
  actionType?: string | null;
  createdAt: string;
}

export interface AppSettings {
  userName: string;
  userAffiliation: string;
  geminiModel: string;
  geminiApiKey: string;
  aiTemperature: number;
  aiPersona: AiPersona;
  autoCompileDelay: number;
  editorFontSize: number;
  editorWordWrap: boolean;
  editorLineNumbers: boolean;
  latexEngine: LatexEngineKind;
  wasmtexAssetBaseUrl: string;
  swiftlatexBaseUrl: string;
  texliveEndpoint: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  userName: 'Researcher',
  userAffiliation: '',
  geminiModel: 'gemini-3.5-flash-lite',
  geminiApiKey: '',
  aiTemperature: 0.2,
  aiPersona: 'academic',
  autoCompileDelay: 1500,
  editorFontSize: 13,
  editorWordWrap: true,
  editorLineNumbers: true,
  latexEngine: 'pdflatex',
  wasmtexAssetBaseUrl: '/',
  swiftlatexBaseUrl: '/swiftlatex',
  texliveEndpoint: 'https://texlive2.swiftlatex.com/',
};

export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  file?: string | null;
  line?: number | null;
  column?: number | null;
  source: string;
}

export interface BuildResult {
  buildId: string;
  cached: boolean;
  status: 'success' | 'error' | 'timeout' | 'unavailable';
  durationMs: number;
  diagnostics: Diagnostic[];
  pdfBytes?: Uint8Array;
  synctexRaw?: string;
  log?: string;
}

export interface SearchHit {
  kind: 'chunk' | 'note' | 'document';
  docId: string;
  workspaceId: string;
  title: string;
  snippet: string;
  page?: number;
  section?: string | null;
  score: number;
}

export interface StorageHealth {
  indexedDbOk: boolean;
  persisted: boolean;
  quotaBytes: number | null;
  usageBytes: number | null;
  latexEngineReady: boolean;
  defaultModel: string;
}
