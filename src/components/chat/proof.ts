/** The part of a passage that proves a claim (T9.39). */

/** A source mark, or the time of a line in a recording: neither is a value. */
const CITE = /\[[\d:]+\]/g;
/** Words that are in every sentence and prove nothing. */
const COMMON = new Set('the and for with that this from are was were has have its not but you your can must will all any into per each when then than'.split(' '));

function words(text: string): Set<string> {
  const found = text.toLowerCase().replace(CITE, ' ').match(/[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu) ?? [];
  // "phone" and "phones" are one word.
  return new Set(found.filter((w) => /\p{N}/u.test(w) || (w.length > 2 && !COMMON.has(w))).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));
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
 * plain word in common, unless one is the whole claim, and a fifth of the claim.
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
    // The "4." of a heading belongs to the words after it.
    if (!/\p{L}/u.test(part)) continue;
    const has = words(part);
    const shared = [...wanted].filter((w) => has.has(w)).reduce((n, w) => n + weight(w), 0);
    // Of two sentences that share the same, the shorter one is the closer.
    const score = shared - has.size / 1000;
    if (shared >= Math.max(Math.min(2, total), total / 5) && score > bestScore) {
      bestScore = score;
      const lead = part.length - part.trimStart().length;
      best = [start + lead, start + part.trimEnd().length];
    }
    start = end;
  }
  return best;
}

/**
 * The page the marked words are on, when a whole file is the passage: the last
 * "[page 7]" before their end, because a page mark can be the start of a sentence.
 * Only answers from before T9.101 have such a passage.
 */
export function pageAt(passage: string, part: [number, number] | null): number {
  const before = passage.slice(0, part?.[1] ?? 0);
  return Number([...before.matchAll(/^\[page (\d+)\]$/gm)].pop()?.[1] ?? 0);
}

/**
 * When the marked words of a recording were said, in seconds: the last time
 * written before them, or at their start. Each line has its time, "[1:07]".
 */
export function saidAt(passage: string, part: [number, number] | null): number | null {
  const times = [...passage.matchAll(/^\[(?:(\d+):)?(\d{1,2}):(\d\d)\]/gm)];
  const m = part ? times.filter((t) => t.index! <= part[0]).pop() : times[0];
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
