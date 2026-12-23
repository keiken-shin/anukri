/**
 * Put spoken words in a text at `at`, with a space where they would touch
 * other words. `end` is where they end.
 */
export function insertWords(text: string, at: number, words: string): { value: string; end: number } {
  const [before, after] = [text.slice(0, at), text.slice(at)];
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const tail = after && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  const start = before + lead + words;
  return { value: start + tail + after, end: start.length };
}
