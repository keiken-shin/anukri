import { diffLines, diffWords } from 'diff';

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
