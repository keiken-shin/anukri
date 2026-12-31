/**
 * T7.9, need 5 of the design brief: a new user did not understand the model
 * memory figure. The assembler's report, said in pages instead of tokens and
 * grouped the way a person thinks of it.
 */

/** About one page of text. The unit the panel counts in; tokens are what the model counts. */
export const TOKENS_PER_PAGE = 500;

/** The share of the window kept back for the answer: `OUTPUT_RESERVE` in `core/context.rs`. */
const OUTPUT_RESERVE = 0.25;

export interface ReportSection {
  kind: string;
  label: string;
  tokens: number;
  included: boolean;
  dropped_reason?: string | null;
}

export interface Report {
  budget_tokens: number;
  used_tokens: number;
  free_tokens: number;
  chars_per_token: number;
  messages_dropped: number;
  sections: ReportSection[];
}

export type PartId = 'tools' | 'rules' | 'memory' | 'drafts' | 'talk' | 'documents' | 'reply';

export interface Part {
  id: PartId;
  name: string;
  detail: string;
  tokens: number;
  pages: number;
  pagesText: string;
}

export interface LeftOut {
  name: string;
  why: string;
}

export interface Room {
  windowTokens: number;
  windowPages: number;
  pagesLeft: number;
  percentInUse: number;
  nearlyFull: boolean;
  parts: Part[];
  leftOut: LeftOut[];
}

/** Which part each section of the report belongs to, in the order they are shown. */
const GROUPS: [PartId, string, string[]][] = [
  ['tools', 'Tools the model can use', ['tools']],
  ['rules', 'Instructions and persona', ['persona', 'project_instructions', 'project_checks']],
  ['memory', 'Notes and plan', ['memory', 'graph', 'tasks', 'work_notes', 'earlier_sessions']],
  ['drafts', 'Drafts', ['drafts']],
  ['talk', 'This conversation', ['recap', 'conversation']],
  ['documents', 'Documents and files', ['documents', 'files', 'code_map']],
];

const pagesOf = (tokens: number) => Math.round(tokens / TOKENS_PER_PAGE);

function pagesText(tokens: number): string {
  const n = pagesOf(tokens);
  if (n === 0) return tokens > 0 ? 'under a page' : '0 pages';
  return n === 1 ? '1 page' : `${n} pages`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function room(report: Report): Room {
  const windowTokens = Math.round(report.budget_tokens / (1 - OUTPUT_RESERVE));
  const reserve = windowTokens - report.budget_tokens;
  const inUse = report.used_tokens + reserve;

  const parts: Part[] = [];
  for (const [id, name, kinds] of GROUPS) {
    const kept = report.sections.filter((s) => s.included && kinds.includes(s.kind));
    if (kept.length === 0) continue;
    const tokens = kept.reduce((n, s) => n + s.tokens, 0);
    parts.push({
      id,
      name,
      // A part that can hold several kinds says which ones it holds.
      detail: kinds.length > 1 ? kept.map((s) => s.label).join(', ') : '',
      tokens,
      pages: pagesOf(tokens),
      pagesText: pagesText(tokens),
    });
  }
  parts.push({
    id: 'reply',
    name: 'Kept free for the answer',
    detail: 'So a long answer is not cut off',
    tokens: reserve,
    pages: pagesOf(reserve),
    pagesText: pagesText(reserve),
  });

  const leftOut: LeftOut[] = report.sections
    .filter((s) => s.dropped_reason)
    .map((s) => ({ name: s.included ? `Some ${s.label}` : capital(s.label), why: capital(s.dropped_reason!) }));
  if (report.messages_dropped > 0) {
    leftOut.push({
      name: report.messages_dropped === 1 ? '1 older message' : `${report.messages_dropped} older messages`,
      why: 'The start of this conversation, left out to make room. The newest messages are always kept.',
    });
  }

  const percentInUse = windowTokens ? Math.min(100, Math.round((inUse / windowTokens) * 100)) : 0;
  return {
    windowTokens,
    windowPages: pagesOf(windowTokens),
    pagesLeft: Math.max(0, pagesOf(report.free_tokens)),
    percentInUse,
    nearlyFull: percentInUse >= 85,
    parts,
    leftOut,
  };
}
