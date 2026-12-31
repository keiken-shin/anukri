import type { Source } from '@/components/chat/Citations';

export interface Turn {
  question?: string;
  /** Names of the files that came with it. */
  files: string[];
  answer: string;
  sources: Source[] | null;
}

/**
 * A chat as one text, to share (T11.49). The source numbers of an older chat
 * begin again with each answer. In one text a number may mean one thing only,
 * so the second one gets a new number.
 */
export function wholeChat(title: string, turns: Turn[]): { markdown: string; sources: Source[] } {
  const used = new Map<number, Source>();
  const same = (a: Source, b: Source) => a.object_id === b.object_id && a.page === b.page && a.text === b.text;
  // Above every number that is in the chat already.
  let next = Math.max(0, ...turns.flatMap((t) => (t.sources ?? []).map((s) => s.n))) + 1;
  const renumber = (t: Turn) =>
    t.answer.replace(/\[(\d{1,3})\]/g, (mark, digits) => {
      const s = t.sources?.find((x) => x.n === Number(digits));
      if (!s) return mark;
      const there = used.get(s.n);
      if (!there || same(there, s)) {
        used.set(s.n, s);
        return mark;
      }
      const again = [...used].find(([, u]) => same(u, s))?.[0];
      const n = again ?? next++;
      used.set(n, { ...s, n });
      return `[${n}]`;
    });

  const parts = turns.map((t) => {
    const asked = [t.question?.trim(), t.files.length > 0 && `Files: ${t.files.join(', ')}`].filter(Boolean).join('\n\n');
    const quote = asked && `**You**\n\n${asked.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}`;
    const answer = t.answer.trim() && `**Anukri**\n\n${renumber(t).trim()}`;
    return [quote, answer].filter(Boolean).join('\n\n');
  });
  return { markdown: [`# ${title}`, ...parts.filter(Boolean)].join('\n\n'), sources: [...used.values()].sort((a, b) => a.n - b.n) };
}
