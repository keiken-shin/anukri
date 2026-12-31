/**
 * The tabs beside a page, as plain data (T11.49). `uiStore.ts` keeps them.
 *
 * Each page has its own: what is open beside one chat has nothing to do with
 * the next one, and is there again when the person comes back.
 */
import type { MadeFile } from '@/components/chat/FileCard';
import type { Source } from '@/components/chat/Citations';
import type { Attachment } from '@/types';

/**
 * The passage the reader is checking a claim against (T7.4).
 * `sources` is the ones the answer cites, in reading order, so the tab can
 * step to the next claim and its count is right.
 */
export interface Proof {
  messageId: string;
  sources: Source[];
  n: number;
  /** The sentence the reader clicked in. After J or K it is read from the page. */
  claim?: string;
  /** It stands behind a mark in the open draft, and is shown under it. */
  inDraft?: boolean;
}

/** A draft; `n` is a version, else the latest. */
export interface OpenDraft {
  id: string;
  n?: number;
  title?: string;
}

/** A file: one that was attached, one Anukri read, or one an answer made. */
export type OpenFile = Pick<Attachment, 'id' | 'name' | 'picture'> & Partial<Pick<Attachment, 'type' | 'objectId'>> & { made?: MadeFile };

export type Tab = {
  id: string;
  /** A draft that came in while the person looked at something else. */
  dot?: boolean;
  /** Opened by a source mark, so the next mark takes its place. */
  passing?: boolean;
} & (
  | { kind: 'new' | 'notes' | 'graph' | 'docs' }
  | { kind: 'draft'; draft: OpenDraft; proof?: Proof }
  | { kind: 'file'; file: OpenFile; proof?: Proof; /** Where to go. `at` makes a second click on the same page count. */ page?: { n: number; at: number } }
);

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
export type Want = Without<Tab, 'id'>;

export interface Place {
  tabs: Tab[];
  on: string | null;
  /** The tabs are on the screen. */
  pane: boolean;
  /** They made room for the overview, and come back when it closes. */
  back?: boolean;
  /** The person asked for the overview here, so it shows even when it is empty. */
  asked?: boolean;
  /** Drafts that nobody has looked at yet. */
  news: string[];
}

export const EMPTY: Place = { tabs: [], on: null, pane: false, news: [] };

let made = 0;
const newId = () => `t${++made}-${Math.random().toString(36).slice(2, 8)}`;

export function keyOf(t: Want): string {
  return t.kind === 'draft' ? `draft ${t.draft.id}` : t.kind === 'file' ? `file ${t.file.objectId ?? t.file.id}` : t.kind;
}

export const tabOn = (p: Place): Tab | undefined => p.tabs.find((t) => t.id === p.on);

/** Bring it to the front: its own tab if it has one, else an empty or a passing one, else a new one. `one`: this page has only one tab. */
export function openTab(p: Place, want: Want, one = false): Place {
  const key = keyOf(want);
  const was = p.tabs.find((t) => keyOf(t) === key);
  const front = tabOn(p);
  const into = was ?? (one ? p.tabs[0] : front?.kind === 'new' ? front : want.passing ? p.tabs.find((t) => t.passing) : undefined);
  const tab = { ...want, id: into?.id ?? newId(), passing: want.passing && (!was || was.passing) } as Tab;
  return {
    ...p,
    tabs: into ? p.tabs.map((t) => (t === into ? tab : t)) : [...p.tabs, tab],
    on: tab.id,
    pane: true,
    back: false,
    news: seen(p.news, tab),
  };
}

const seen = (news: string[], t?: Tab) => (t?.kind === 'draft' && news.includes(t.draft.id) ? news.filter((id) => id !== t.draft.id) : news);

export function pickTab(p: Place, id: string): Place {
  return { ...p, on: id, tabs: p.tabs.map((t) => (t.id === id && t.dot ? { ...t, dot: false } : t)), news: seen(p.news, p.tabs.find((t) => t.id === id)) };
}

/** The one to the right comes to the front, as in a browser. */
export function shutTab(p: Place, id: string): Place {
  const at = p.tabs.findIndex((t) => t.id === id);
  if (at < 0) return p;
  const tabs = p.tabs.filter((t) => t.id !== id);
  const next = { ...p, tabs, pane: p.pane && tabs.length > 0 };
  const front = p.on === id ? (tabs[at] ?? tabs[at - 1]) : undefined;
  return front ? pickTab(next, front.id) : { ...next, on: tabs.length ? p.on : null };
}

/** `id` goes to the place of `to`. */
export function moveTab(p: Place, id: string, to: string): Place {
  const from = p.tabs.findIndex((t) => t.id === id);
  const at = p.tabs.findIndex((t) => t.id === to);
  if (from < 0 || at < 0 || from === at) return p;
  const tabs = [...p.tabs];
  tabs.splice(at, 0, ...tabs.splice(from, 1));
  return { ...p, tabs, on: id };
}

/** A new version of a draft is there. It waits with a dot, and takes nothing away from the person. */
export function draftCame(p: Place, id: string): Place {
  const key = keyOf({ kind: 'draft', draft: { id } });
  const front = tabOn(p);
  // It is on the screen already. An older version gives way to the new one.
  if (p.pane && front && keyOf(front) === key) return { ...p, tabs: p.tabs.map((t) => (t === front ? { ...t, draft: { id } } as Tab : t)) };
  const news = p.news.includes(id) ? p.news : [...p.news, id];
  if (p.tabs.some((t) => keyOf(t) === key)) return { ...p, news, tabs: p.tabs.map((t) => (keyOf(t) === key ? { ...t, dot: true, draft: { id } } as Tab : t)) };
  return { ...p, news, tabs: p.tabs.length ? [...p.tabs, { id: newId(), kind: 'draft', draft: { id }, dot: true }] : p.tabs };
}
