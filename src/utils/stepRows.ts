/**
 * The steps of an answer as the lines a person sees (T11.37).
 *
 * One line for each call was fine for four calls. A long document takes sixty,
 * all with the same words, so reads of one document are one line that counts
 * up, and the same tool used again and again is one line too.
 */
import { toolDid, toolWords } from './toolWords.ts';

/** What came before an answer: a thought, or tools that were called together. */
export type StepEvent =
  | { type: 'thought'; id: string; content: string; live?: boolean }
  | { type: 'tool_call'; id: string; calls: any[]; results: any[] }
  | { type: 'tool_result'; id: string; content: string; name?: string };

export interface Thought {
  type: 'thought';
  id: string;
  content: string;
  live?: boolean;
}

export interface Call {
  type: 'call';
  id: string;
  name: string;
  args: unknown;
  /** Missing while it works, while it waits, and when it never ran. */
  result?: string;
}

/** `active`: this is what happens now. At most one line has it. */
export type Row =
  | Thought
  | { type: 'read'; id: string; file: string; unit: 'page' | 'part'; numbers: number[]; total: number; latest: string; inside: (Call | Thought)[]; active?: boolean }
  | { type: 'tool'; id: string; name: string; inside: (Call | Thought)[]; active?: boolean; waiting?: boolean }
  | { type: 'skipped'; id: string; text: string }
  | { type: 'noted'; id: string; notes: string[] };

function parse(v: unknown): any {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/** The pages a call gave the model: from its result, never from what it asked for. */
export function pagesOf(result: unknown): { file: string; unit: 'page' | 'part'; first: number; last: number; total: number } | null {
  const r = parse(result);
  if (!r || typeof r !== 'object' || r.error || typeof r.file !== 'string' || !Array.isArray(r.pages) || r.pages.length === 0) return null;
  const at = (p: any) => Number(String(p?.from ?? '').match(/, (?:p\.|part) (\d+)/)?.[1]);
  const first = Number(r.first) || at(r.pages[0]);
  const last = Number(r.last) || at(r.pages[r.pages.length - 1]);
  if (!first || !last) return null;
  return { file: r.file, unit: / parts$/.test(r.of ?? '') ? 'part' : 'page', first, last, total: Number(r.total) || parseInt(r.of, 10) || 0 };
}

/** "page 4", "pages 1 to 4". */
export function span(unit: string, first: number, last: number): string {
  return first === last ? `${unit} ${first}` : `${unit}s ${first} to ${last}`;
}

export function stepRows(events: StepEvent[], { working, writing = false, notes = [] }: { working: boolean; writing?: boolean; notes?: string[] }): Row[] {
  const rows: Row[] = [];
  const skipped: Call[] = [];
  let held: Thought[] = [];

  /** The line a finished call belongs to, when there is one already. */
  const lineFor = (c: Call): Row | undefined => {
    const pages = pagesOf(c.result);
    if (pages) return rows.find((r) => r.type === 'read' && r.file === pages.file);
    const last = rows[rows.length - 1];
    return last?.type === 'tool' && last.name === c.name ? last : undefined;
  };

  const put = (c: Call): Row => {
    const pages = pagesOf(c.result);
    let row = lineFor(c);
    if (!row) {
      row = pages
        ? { type: 'read', id: c.id, file: pages.file, unit: pages.unit, numbers: [], total: pages.total, latest: '', inside: [] }
        : { type: 'tool', id: c.id, name: c.name, inside: [] };
      rows.push(row);
    }
    if (row.type === 'read' && pages) {
      const all = new Set(row.numbers);
      for (let n = pages.first; n <= pages.last; n++) all.add(n);
      row.numbers = [...all].sort((a, b) => a - b);
      row.total = Math.max(row.total, pages.total);
      row.latest = span(pages.unit, pages.first, pages.last);
    }
    if (row.type === 'read' || row.type === 'tool') row.inside.push(c);
    return row;
  };

  events.forEach((e, at) => {
    if (e.type === 'thought') {
      held.push({ type: 'thought', id: e.id, content: e.content, live: e.live });
      return;
    }
    const newest = at === events.length - 1;
    const calls: Call[] =
      e.type === 'tool_result'
        ? [{ type: 'call', id: e.id, name: e.name ?? '', args: undefined, result: e.content }]
        : e.calls.map((c, i) => ({
            type: 'call',
            id: c?.id || `${e.id}-${i}`,
            name: c?.function?.name ?? '',
            args: c?.function?.arguments,
            result: (e.results.find((r) => c?.id && r.tool_call_id === c.id) ?? (c?.id ? undefined : e.results[i]))?.content,
          }));
    const done = calls.filter((c) => c.result !== undefined);
    // A thought that led only to more of the same goes into that line.
    const joins = done.length === calls.length ? done.map(lineFor) : [];
    const into = joins.length > 0 && joins.every(Boolean) ? joins[0] : undefined;
    if (into && (into.type === 'read' || into.type === 'tool')) into.inside.push(...held);
    else rows.push(...held);
    held = [];

    let row: Row | undefined;
    done.forEach((c) => (row = put(c)));
    const open = calls.filter((c) => c.result === undefined);
    if (!working || !newest) skipped.push(...open);
    else open.forEach((c, i) => rows.push({ type: 'tool', id: c.id, name: c.name, inside: [c], active: i === 0, waiting: i > 0 }));
    // The pages are there in no time. Reading them is what the model does next.
    const later = events.slice(at + 1).some((x) => x.type !== 'thought');
    if (working && !writing && !later && open.length === 0 && row?.type === 'read') row.active = true;
  });

  if (skipped.length > 0) {
    const what = skipped.every((c) => c.name === 'read_document') ? 'reads' : 'steps';
    rows.push({ type: 'skipped', id: 'skipped', text: skipped.length === 1 ? `Did not run: ${toolDid(skipped[0].name, skipped[0].args)}` : `${skipped.length} ${what} did not run` });
  }
  if (notes.length > 0) rows.push({ type: 'noted', id: 'noted', notes });
  return [...rows, ...held];
}

/** A line with several calls, in words: "Searched the web 4 times". */
export function toolLine(name: string, calls: Call[]): { did: string; what: string } {
  if (calls.length === 1) return toolWords(name, calls[0].args);
  return { did: toolWords(name, null, calls.length).did, what: '' };
}
