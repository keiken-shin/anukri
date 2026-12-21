import { FileCode2, FileText, type LucideIcon } from 'lucide-react';

/**
 * Every kind of draft, and the only place the app treats them differently.
 * Adding a kind means adding it here and to `KINDS` in `core/drafts.rs`.
 */
export type DraftKind = 'document' | 'code';

export interface KindSpec {
  label: string;
  icon: LucideIcon;
  /** How "Show what changed" compares two versions. */
  compare: 'words' | 'lines';
  /** A document saves as Word, PDF or Markdown; code saves as its own file. */
  save: 'document' | 'text';
}

export const KINDS: Record<DraftKind, KindSpec> = {
  document: { label: 'Document', icon: FileText, compare: 'words', save: 'document' },
  code: { label: 'Code', icon: FileCode2, compare: 'lines', save: 'text' },
};

export function kindOf(kind: string): KindSpec {
  return KINDS[kind as DraftKind] ?? KINDS.document;
}

const EXTENSIONS: Record<string, string> = {
  html: 'html',
  javascript: 'js',
  js: 'js',
  typescript: 'ts',
  ts: 'ts',
  python: 'py',
  rust: 'rs',
  css: 'css',
  json: 'json',
  markdown: 'md',
};

/** The file extension a code draft saves with. */
export function codeExtension(language: string | null | undefined): string {
  return EXTENSIONS[(language ?? '').toLowerCase()] ?? 'txt';
}
