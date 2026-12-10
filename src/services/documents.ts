import { invoke } from '@tauri-apps/api/core';

/**
 * Files the app can read. Must match `EXTENSIONS` in
 * `src-tauri/src/core/docs.rs`, which refuses anything else by name.
 */
export const DOC_EXTS = [
  'pdf', 'docx', 'xlsx', 'xls', 'xlsm', 'ods',
  'txt', 'md', 'markdown', 'csv', 'json', 'log', 'html', 'htm', 'css', 'xml',
  'yaml', 'yml', 'toml', 'rs', 'ts', 'tsx', 'js', 'jsx', 'py',
];

export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp'];

/** Past this size a document is searched instead of sent whole (`INLINE_MAX_CHARS` in docs.rs). */
export const INLINE_MAX_CHARS = 24_000;

export interface DocumentInfo {
  object_id: string;
  owner: string;
  name: string;
  status: 'reading' | 'ready' | 'failed';
  error: string | null;
  pages: number;
  chars: number;
  chunks: number;
  embed_model: string | null;
}

/** Read a stored file into the search index. Rejects with a readable reason. */
export function indexDocument(objectId: string, name: string, owner?: string): Promise<DocumentInfo> {
  return invoke<DocumentInfo>('index_document', { objectId, name, owner: owner ?? null });
}

export function getDocuments(owner: string): Promise<DocumentInfo[]> {
  return invoke<DocumentInfo[]>('get_documents', { owner });
}

/** "12 pages", "1 sheet": what was read, in the file's own terms. */
export function describeDocument(d: DocumentInfo): string {
  const ext = d.name.split('.').pop()?.toLowerCase() ?? '';
  if (['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)) return `${d.pages} ${d.pages === 1 ? 'sheet' : 'sheets'}`;
  if (ext === 'pdf') return `${d.pages} ${d.pages === 1 ? 'page' : 'pages'}`;
  // Word and text have no stored pages; about 3,000 characters fill one.
  const n = Math.max(1, Math.round(d.chars / 3000));
  return `about ${n} ${n === 1 ? 'page' : 'pages'}`;
}
