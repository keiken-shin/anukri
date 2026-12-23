/**
 * A note block is one text, with one note on each line. These change one line
 * and leave the others as they are.
 */
export const linesOf = (content: string) => content.split('\n').map((l) => l.trim()).filter(Boolean);

/** Put `text` in the place of the line `old`. No text takes the line out; more
 *  than one line of text becomes more than one note. */
export function withLine(content: string, old: string | null, text: string): string {
  const lines = linesOf(content);
  const fresh = linesOf(text).filter((l) => l === old || !lines.includes(l));
  const at = old === null ? -1 : lines.indexOf(old);
  if (at < 0) return [...lines, ...fresh].join('\n');
  return [...lines.slice(0, at), ...fresh, ...lines.slice(at + 1)].join('\n');
}

/** A note as it is read: without the dash a list line starts with. */
export const shown = (line: string) => line.replace(/^[-*•]\s+/, '');
