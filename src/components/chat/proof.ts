/** The part of a passage that proves a claim (T9.39). */

const CITE = /\[\d{1,3}\]/g;
/** Words that are in every sentence and prove nothing. */
const COMMON = new Set('the and for with that this from are was were has have its not but you your can must will all any into per each when then than'.split(' '));

function words(text: string): Set<string> {
  const found = text.toLowerCase().replace(CITE, ' ').match(/[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu) ?? [];
  return new Set(found.filter((w) => /\p{N}/u.test(w) || (w.length > 2 && !COMMON.has(w))));
}

/** The last sentence of the text before a source mark: the claim it proves. */
export function claimIn(textBefore: string): string {
  const parts = textBefore.trim().split(/(?<=[.!?])\s+(?=\S*\p{L})/u).filter((s) => words(s).size > 0);
  return parts[parts.length - 1] ?? '';
}

/**
 * Where in `passage` the sentence is that shares the most with `claim`, or
 * null when none shares enough. A number counts for three words: in a manual
 * the value is what a reader checks.
 *
 * A wrong mark is worse than none, so there are two floors: more than one
 * plain word in common, and a fifth of the claim.
 */
export function provingPart(passage: string, claim: string): [number, number] | null {
  const wanted = words(claim);
  if (!wanted.size) return null;
  const weight = (w: string) => (/\p{N}/u.test(w) ? 3 : 1);
  const total = [...wanted].reduce((n, w) => n + weight(w), 0);

  let best: [number, number] | null = null;
  let bestScore = 0;
  let start = 0;
  // A sentence ends at a stop or a blank line, and a list item or a table row
  // at its line end. A single line break inside a sentence is only the page.
  const ends = [...passage.matchAll(/[.!?](?=\s)|\n\s*\n|\n(?=\s*(?:[-*|]|\u2022|\d+[.)]\s))/g)].map((m) => m.index! + m[0].length);
  for (const end of [...ends, passage.length]) {
    const part = passage.slice(start, end);
    const has = words(part);
    const shared = [...wanted].filter((w) => has.has(w)).reduce((n, w) => n + weight(w), 0);
    // Of two sentences that share the same, the shorter one is the closer.
    const score = shared - has.size / 1000;
    if (shared >= Math.max(2, total / 5) && score > bestScore) {
      bestScore = score;
      const lead = part.length - part.trimStart().length;
      best = [start + lead, start + part.trimEnd().length];
    }
    start = end;
  }
  return best;
}
