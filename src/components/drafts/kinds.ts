import { DiagramIcon, FileCode, FileText, type Icon } from '@/components/icons';

/**
 * Every kind of draft, and the only place the app treats them differently.
 * Adding a kind means adding it here and to `KINDS` in `core/drafts.rs`.
 */
export type DraftKind = 'document' | 'code' | 'diagram';

export interface KindSpec {
  label: string;
  icon: Icon;
  /** How "Show what changed" compares two versions. */
  compare: 'words' | 'lines';
  /** A document saves as Word, PDF or Markdown, code as its own file, a diagram as a picture. */
  save: 'document' | 'text' | 'picture';
}

export const KINDS: Record<DraftKind, KindSpec> = {
  document: { label: 'Document', icon: FileText, compare: 'words', save: 'document' },
  code: { label: 'Code', icon: FileCode, compare: 'lines', save: 'text' },
  diagram: { label: 'Diagram', icon: DiagramIcon, compare: 'lines', save: 'picture' },
};

export function kindOf(kind: string): KindSpec {
  return KINDS[kind as DraftKind] ?? KINDS.document;
}

type Kinded = { kind: string; language: string | null };

/** A page that can be shown as it looks, not only as code. */
export const isPage = (d: Kinded) => kindOf(d.kind).save === 'text' && (d.language ?? '').toLowerCase() === 'html';

/** Drawn from its text. */
export const isDiagram = (d: Kinded) => kindOf(d.kind).save === 'picture';

/** What a draft is, in a word: Document, Page, or the language it is written in. */
export function kindName(d: Kinded): string {
  if (isPage(d)) return 'Page';
  const spec = kindOf(d.kind);
  return spec.save === 'text' && d.language ? d.language[0].toUpperCase() + d.language.slice(1) : spec.label;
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
