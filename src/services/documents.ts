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

/** Videos and recordings, read by listening. Must match `RECORDINGS` in docs.rs. */
export const RECORDING_EXTS = [
  'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'mp3', 'm4a', 'wav', 'wma', 'aac', 'flac',
];

const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
export const isRecording = (name: string) => RECORDING_EXTS.includes(extOf(name));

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
  /** Where the file is in the project's linked folder; null for an upload. */
  path: string | null;
}

/** What a folder sync did (`SyncReport` in core/docs.rs). */
export interface SyncReport {
  added: number;
  changed: number;
  removed: number;
  files: number;
  capped: boolean;
  busy: boolean;
}

/** Read new and changed files of a project's linked folder, in the background. */
export function syncFolder(projectId: string): Promise<SyncReport> {
  return invoke<SyncReport>('sync_folder', { projectId });
}

/** Read a stored file into the search index. Rejects with a readable reason. */
export function indexDocument(objectId: string, name: string, owner?: string): Promise<DocumentInfo> {
  return invoke<DocumentInfo>('index_document', { objectId, name, owner: owner ?? null });
}

const PIECE = 8 * 1024 * 1024;

/**
 * Listen to a video or a recording and read it into the search index. `from`
 * is its place on the disk, or the file itself when it was dropped here. That
 * one goes over in pieces: a video does not fit in memory. `onHere` runs when
 * all of it can be read, before the listening, which takes the longest.
 */
export async function readRecording(objectId: string, name: string, from: string | File, owner?: string, onHere?: () => Promise<void>): Promise<DocumentInfo> {
  if (typeof from !== 'string') {
    // Only its ending is used, and a header cannot hold every letter.
    const headers = { 'x-id': objectId, 'x-name': encodeURIComponent(name) };
    for (let at = 0; at < from.size; at += PIECE) {
      await invoke('recording_piece', await from.slice(at, at + PIECE).arrayBuffer(), { headers });
    }
  }
  await onHere?.();
  return invoke<DocumentInfo>('read_recording', {
    objectId,
    name,
    path: typeof from === 'string' ? from : null,
    owner: owner ?? null,
  });
}

export function getDocuments(owner: string): Promise<DocumentInfo[]> {
  return invoke<DocumentInfo[]>('get_documents', { owner });
}

/** "12 pages", "1 sheet", "3 minutes of speech": what was read, in the file's own terms. */
export function describeDocument(d: DocumentInfo): string {
  const ext = d.name.split('.').pop()?.toLowerCase() ?? '';
  if (['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)) return `${d.pages} ${d.pages === 1 ? 'sheet' : 'sheets'}`;
  if (isRecording(d.name)) return `${d.pages} ${d.pages === 1 ? 'minute' : 'minutes'} of speech`;
  if (ext === 'pdf') return `${d.pages} ${d.pages === 1 ? 'page' : 'pages'}`;
  // Word and text have no stored pages; about 3,000 characters fill one.
  const n = Math.max(1, Math.round(d.chars / 3000));
  return `about ${n} ${n === 1 ? 'page' : 'pages'}`;
}
