import { diffArrays, diffLines, diffWords } from 'diff';

export interface Change {
  added: boolean;
  removed: boolean;
  text: string;
}

/** What changed between two versions of a draft: by word for writing, by line for code. */
export function changes(before: string, after: string, by: 'words' | 'lines'): Change[] {
  const parts = by === 'words' ? diffWords(before, after) : diffLines(before, after);
  return parts.map((p) => ({ added: !!p.added, removed: !!p.removed, text: p.value }));
}

export interface BlockChange {
  /** `edited`: a plain paragraph whose words changed, compared by word. */
  kind: 'same' | 'added' | 'removed' | 'edited';
  before: string;
  after: string;
}

const ITEM = /^(?:[-*+]|\d+[.)])\s/;

/** Markdown cut at its blank lines and between the items of a list, so one
 *  changed rule does not mark the whole list. A fenced code block stays whole. */
function blocks(markdown: string): string[] {
  const out: string[] = [];
  let at: string[] = [];
  let fence = '';
  for (const line of markdown.split('\n')) {
    const mark = line.match(/^\s*(```+|~~~+)/)?.[1] ?? '';
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? '' : mark;
    const blank = !fence && !line.trim();
    if ((blank || (!fence && ITEM.test(line))) && at.length) {
      out.push(at.join('\n'));
      at = [];
    }
    if (!blank) at.push(line);
  }
  if (at.length) out.push(at.join('\n'));
  return out;
}

/** Marks inside a heading, list, table, quotation or code would break it. */
const isPlain = (block: string) => !/^\s*([#>|]|[-*+]\s|\d+[.)]\s|```|~~~|\$\$)/.test(block);

/**
 * What changed in a document, block by block, so each block can still be drawn
 * as formatted text (T7.16).
 */
export function blockChanges(before: string, after: string): BlockChange[] {
  const out: BlockChange[] = [];
  const parts = diffArrays(blocks(before), blocks(after));
  for (let i = 0; i < parts.length; i++) {
    const { added, removed, value } = parts[i];
    if (!added && !removed) {
      // One piece, so its headings and lists keep the space between them.
      const text = value.reduce((all, b) => (all ? `${all}${ITEM.test(b) ? '\n' : '\n\n'}${b}` : b), '');
      out.push({ kind: 'same', before: text, after: text });
      continue;
    }
    const other = parts[i + 1];
    const gone = removed ? value : other?.removed ? other.value : [];
    const come = added ? value : other?.added ? other.value : [];
    if (gone.length && come.length) i++;
    for (let k = 0; k < Math.max(gone.length, come.length); k++) {
      const [b, a] = [gone[k], come[k]];
      if (b !== undefined && a !== undefined && isPlain(b) && isPlain(a)) out.push({ kind: 'edited', before: b, after: a });
      else {
        if (b !== undefined) out.push({ kind: 'removed', before: b, after: '' });
        if (a !== undefined) out.push({ kind: 'added', before: '', after: a });
      }
    }
  }
  return out;
}
