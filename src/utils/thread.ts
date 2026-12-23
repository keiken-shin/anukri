import type { Message } from '@/types';

/** The parent of a chat's first message. A first question that was edited is
 *  saved with it, so both wordings are versions of the same question. */
export const ROOT = 'root';

/**
 * The messages on the page, and the versions to choose from under each parent.
 * `chosen` is the version picked for a parent; without one it is the newest.
 */
export function threadOf(messages: Message[], chosen: Record<string, string> = {}) {
  const sorted = [...messages].sort((a, b) => a.sort_order - b.sort_order);
  const versions: Record<string, Message[]> = {};
  sorted.forEach((m, i) => {
    // Messages from before branches existed have no parent: the one before.
    const parent = m.parent_id || (i > 0 ? sorted[i - 1].id : ROOT);
    (versions[parent] ??= []).push(m);
  });

  const path: Message[] = [];
  let next = versions[ROOT];
  while (next?.length) {
    const parent = path.length ? path[path.length - 1].id : ROOT;
    const at = next.find((m) => m.id === chosen[parent]) ?? next[next.length - 1];
    path.push(at);
    next = versions[at.id];
  }
  return { path, versions };
}
