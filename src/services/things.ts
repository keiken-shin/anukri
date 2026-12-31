/**
 * Everything of the chat on the screen that can be opened: its documents,
 * its findings, its drafts and its files (T11.49).
 *
 * The chat page collects it once. The overview, the tabs and the window with
 * the tabs all show the same list.
 */
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { madeFiles, type MadeFile } from '@/components/chat/FileCard';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import type { RunState } from '@/stores/runStore';
import type { Attachment, Message } from '@/types';
import { answerOf } from '@/utils/answer';
import { docsOf, findingOf, ranked, type Doc, type Finding } from '@/utils/docs';
import { hold } from '@/utils/softly';
import { describeDocument, getDocuments, INLINE_MAX_CHARS, type DocumentInfo } from './documents';
import { lookAt } from './files';
import { useWork } from './work';

export interface Things {
  chat?: string;
  title: string;
  projectId?: string;
  incognito: boolean;
  /** In the order that matters now. */
  docs: Doc[];
  findings: Finding[];
  drafts: Draft[];
  files: MadeFile[];
  /** The document Anukri reads now, and the page it begins at. */
  now: { name: string; from: number } | null;
  working: boolean;
}

export const NOTHING: Things = { title: '', incognito: false, docs: [], findings: [], drafts: [], files: [], now: null, working: false };
export const useThings = create<Things>(() => NOTHING);

const NONE: Draft[] = [];
const POLL_MS = 2000;

/** The page a read that goes on now begins at. */
function readingNow(run: RunState | undefined, names: string[]): Things['now'] {
  const last = run?.status === 'running' ? run.toolActivity[run.toolActivity.length - 1] : undefined;
  if (last?.toolName !== 'read_document') return null;
  try {
    const { file, from_page } = JSON.parse(last.arguments ?? '');
    const asked = String(file).toLowerCase();
    const name = names.find((n) => n.toLowerCase() === asked) ?? names.find((n) => n.toLowerCase().includes(asked));
    return name ? { name, from: Number(from_page) || 1 } : null;
  } catch {
    return null;
  }
}

/** For the chat page only. */
export function useGatherThings(chat: { id?: string; title: string; projectId?: string; incognito: boolean }, path: Message[], run: RunState | undefined) {
  const { id, title, projectId, incognito } = chat;
  const work = useWork(id);
  const revision = useDraftStore((s) => s.revision);

  const [drafts, setDrafts] = useState<{ chat: string; list: Draft[] }>();
  useEffect(() => {
    if (!id) return;
    let live = true;
    hold(invoke<Draft[]>('get_session_drafts', { sessionId: id }))
      .then((list) => live && setDrafts({ chat: id, list }))
      .catch((e) => console.error('Could not read the drafts of this chat:', e));
    return () => {
      live = false;
    };
  }, [id, revision, run?.status]);

  const attached = useMemo(() => {
    const all = path.flatMap((m): Attachment[] => {
      try {
        return m.attachments ? JSON.parse(m.attachments) : [];
      } catch {
        return [];
      }
    });
    return [...new Map(all.filter((a) => a.type !== 'image').map((a) => [a.objectId, a])).values()];
  }, [path]);

  // What is known about each file. One that is still being read is asked again.
  const [looks, setLooks] = useState<Record<string, DocumentInfo | null>>({});
  const waits = attached.filter((a) => a.type === 'document' && (looks[a.objectId] === undefined || looks[a.objectId]?.status === 'reading'));
  const waitsKey = waits.map((a) => `${a.objectId}${looks[a.objectId]?.status ?? ''}`).join();
  useEffect(() => {
    if (!waits.length) return;
    let live = true;
    const look = () =>
      Promise.all(waits.map(async (a) => [a.objectId, await lookAt(a.objectId).catch(() => null)] as const)).then((all) => {
        if (live) setLooks((l) => ({ ...l, ...Object.fromEntries(all) }));
      });
    const again = waits.some((a) => looks[a.objectId]);
    const t = again ? setInterval(look, POLL_MS) : void look();
    return () => {
      live = false;
      clearInterval(t ?? undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitsKey]);

  // Files of the workspace have no message they came with. The reading list knows only their names.
  const strangers = work.reads.filter((r) => (r.unit === 'page' || r.unit === 'part') && !attached.some((a) => a.name === r.name)).map((r) => r.name).join('\n');
  const [shelf, setShelf] = useState<DocumentInfo[]>([]);
  useEffect(() => {
    if (!projectId || !strangers) return setShelf([]);
    let live = true;
    getDocuments(projectId).then((d) => live && setShelf(d), () => {});
    return () => {
      live = false;
    };
  }, [projectId, strangers]);

  const findings = useMemo(() => work.notes.map(findingOf), [work.notes]);
  const known = useMemo(() => {
    const of = (d: DocumentInfo | null | undefined, a: { name: string; objectId: string; type: 'text' | 'document' }, sent: boolean) => ({
      name: a.name,
      objectId: a.objectId,
      type: a.type,
      pages: d?.pages ?? 0,
      about: d?.status === 'ready' ? describeDocument(d) : d?.status === 'reading' ? 'opening' : '',
      sent: sent && (a.type === 'text' || (d?.status === 'ready' && d.chars <= INLINE_MAX_CHARS)),
    });
    const names = strangers.split('\n');
    return [
      ...attached.map((a) => of(looks[a.objectId], { name: a.name, objectId: a.objectId, type: a.type as 'text' | 'document' }, true)),
      ...shelf.filter((d) => names.includes(d.name)).map((d) => of(d, { name: d.name, objectId: d.object_id, type: 'document' }, false)),
    ];
  }, [attached, looks, shelf, strangers]);
  const files = useMemo(() => madeFiles(answerOf(path).events), [path]);

  const working = run?.status === 'running';
  const nowKey = JSON.stringify(readingNow(run, known.map((k) => k.name)));
  useLayoutEffect(() => {
    const now: Things['now'] = JSON.parse(nowKey);
    useThings.setState({
      chat: id,
      title,
      projectId,
      incognito,
      docs: ranked(docsOf(known, work.reads), findings, now?.name ?? null, working),
      findings,
      drafts: drafts && drafts.chat === id ? drafts.list : NONE,
      files,
      now,
      working,
    });
  }, [id, title, projectId, incognito, known, work.reads, findings, drafts, files, nowKey, working]);
}
