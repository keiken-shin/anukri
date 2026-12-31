import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DraftsIcon, FileText, GraphIcon, ListPlus, Search, type Icon } from '@/components/icons';
import { FILE_ICON, fileName } from '@/components/chat/FileCard';
import { kindName } from '@/components/drafts/kinds';
import { NOTHING, useThings } from '@/services/things';
import type { Draft } from '@/stores/draftStore';
import { useGraphStore } from '@/stores/graphStore';
import { isChat, tabsHere, useUiStore } from '@/stores/uiStore';
import type { GraphEdge, GraphNode } from '@/types';
import { cn } from '@/utils';
import { progress } from '@/utils/docs';
import { ideasOf } from '@/utils/ideas';
import { FirstDocs, openDoc, openFinding, Row } from './parts';

/** The words that were looked for, marked. */
function Marked({ text, find }: { text: string; find: string }) {
  const at = text.toLowerCase().indexOf(find.toLowerCase());
  if (at < 0) return text;
  // A long note shows the part with the words in it.
  const from = at > 60 ? at - 40 : 0;
  return (
    <>
      {from > 0 && '...'}
      {text.slice(from, at)}
      <mark className="rounded-[3px] bg-marker/55 text-inherit">{text.slice(at, at + find.length)}</mark>
      {text.slice(at + find.length)}
    </>
  );
}

function Card({ icon: Sign, title, end, paper, children, onOpen }: { icon: Icon; title: string; end?: ReactNode; paper?: boolean; children: ReactNode; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={title}
      className="block min-w-0 cursor-pointer overflow-hidden rounded-[13px] bg-muted text-left transition-[background-color,translate] duration-200 outline-none hover:-translate-y-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        aria-hidden
        className={cn(
          'relative mx-1.75 mt-1.75 block h-23 overflow-hidden rounded-lg text-[10.5px] leading-[1.45] after:absolute after:inset-x-0 after:bottom-0 after:h-6.5 after:bg-linear-to-t after:to-transparent',
          paper ? 'on-paper bg-paper font-document text-paper-foreground/80 after:from-paper' : 'bg-card text-muted-foreground after:from-card',
        )}
      >
        {children}
      </span>
      <span className="flex items-center gap-2 px-2.75 pt-2.25 pb-2.5 text-[13px] font-medium">
        <Sign className="size-4 shrink-0" />
        <span className="min-w-0 truncate">{title}</span>
        {end !== undefined && <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{end}</span>}
      </span>
    </button>
  );
}

/** The ideas of this chat as dots, where they stand in the graph. */
function SmallGraph({ nodes, edges }: { nodes: GraphNode[]; edges: GraphEdge[] }) {
  const some = nodes.slice(0, 14);
  const xs = some.map((n) => n.x);
  const ys = some.map((n) => n.y);
  const wide = Math.max(...xs) - Math.min(...xs);
  const high = Math.max(...ys) - Math.min(...ys);
  // Ideas that have no place yet stand in a ring.
  const spot = (n: GraphNode, i: number): [number, number] =>
    wide > 1 && high > 1
      ? [18 + (124 * (n.x - Math.min(...xs))) / wide, 14 + (62 * (n.y - Math.min(...ys))) / high]
      : [80 + 52 * Math.cos((i / some.length) * 6.283), 45 + 28 * Math.sin((i / some.length) * 6.283)];
  const at = new Map(some.map((n, i) => [n.id, spot(n, i)]));
  return (
    <svg viewBox="0 0 160 92" className="size-full" preserveAspectRatio="xMidYMid slice">
      <g className="stroke-foreground/25" strokeWidth="1.3">
        {edges.map((e) => {
          const [a, b] = [at.get(e.source_id), at.get(e.target_id)];
          return a && b && <path key={e.id} d={`M${a}L${b}`} />;
        })}
      </g>
      <g className="stroke-primary" fill="color-mix(in oklab, var(--primary) 42%, var(--card))" strokeWidth="1.4">
        {[...at.values()].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={i === 0 ? 7 : 5} />
        ))}
      </g>
    </svg>
  );
}

/** The first page of the tabs: one search, and a small look into everything there is. */
export function NewTab() {
  const inChat = useUiStore((s) => isChat(s.place));
  const things = useThings();
  // Beside another page, they would be those of the last chat.
  const { chat, projectId, incognito, docs, findings, drafts, files } = inChat ? things : NOTHING;
  const { nodes, edges, fetchGraph } = useGraphStore();
  const { openTab, openDraft, openFile } = useUiStore.getState();
  const [text, setText] = useState('');
  const find = text.trim();
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chat && !incognito) void fetchGraph(projectId);
  }, [chat, incognito, projectId, fetchGraph]);
  const ideas = useMemo(() => (chat && !incognito ? ideasOf(nodes, chat) : []), [nodes, chat, incognito]);

  // The one a person came here for is typed at once.
  const front = useUiStore((s) => tabsHere(s).on);
  useEffect(() => field.current?.focus(), [front]);

  // A chat with nothing in it: look through all drafts.
  const [library, setLibrary] = useState<Draft[]>([]);
  useEffect(() => {
    if (chat || !find) return setLibrary([]);
    let live = true;
    invoke<Draft[]>('list_drafts', { projectId: null, kind: null, query: find }).then((d) => live && setLibrary(d), () => {});
    return () => {
      live = false;
    };
  }, [chat, find]);

  const has = (s: string) => s.toLowerCase().includes(find.toLowerCase());
  const nothing = findings.length + drafts.length + files.length + docs.length + ideas.length === 0;
  const last = findings.slice(-3).reverse();
  const hits = find && [
    ...(chat ? drafts.filter((d) => has(d.title)) : library).slice(0, 20).map((d) => (
      <Row key={d.id} icon={DraftsIcon} end={`${kindName(d)}, version ${d.latest}`} onClick={() => openDraft({ id: d.id })}>
        <Marked text={d.title} find={find} />
      </Row>
    )),
    ...files.filter((f) => has(fileName(f))).map((f, i) => (
      <Row key={`${f.id}-${i}`} icon={FILE_ICON[f.format]} onClick={() => openFile({ id: f.id, name: fileName(f), made: f })}>
        <Marked text={fileName(f)} find={find} />
      </Row>
    )),
    ...docs.filter((d) => has(d.name)).slice(0, 20).map((d) => (
      <Row key={d.objectId ?? d.name} icon={FileText} end={progress(d)} onClick={() => openDoc(d)}>
        <Marked text={d.name} find={find} />
      </Row>
    )),
    ...findings.filter((f) => has(f.said)).slice(0, 50).map((f) => (
      <Row key={f.id} icon={ListPlus} end={f.n && f.place.match(/(p\.|part) \d+/)?.[0]} title={f.said} onClick={() => (f.doc ? openFinding(f) : openTab('notes'))}>
        <Marked text={f.said} find={find} />
      </Row>
    )),
  ];

  return (
    <div data-scroll className="@container/new flex min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto w-full max-w-140 px-6 pt-7 pb-[9vh]">
        <label className="flex h-11.5 cursor-text items-center gap-2.75 rounded-full border border-transparent bg-muted px-4.25 transition-colors focus-within:border-ring focus-within:bg-card focus-within:ring-3 focus-within:ring-ring/20">
          <Search className="size-[18px] shrink-0" />
          <input
            ref={field}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') results.current?.querySelector('button')?.click();
            }}
            placeholder={chat ? 'Search this chat: notes, drafts, files' : 'Search your drafts'}
            aria-label={chat ? 'Search this chat' : 'Search your drafts'}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        {hits ? (
          <div ref={results} className="-mx-2 mt-3.5">
            {hits.length > 0 ? hits : <p className="px-2.5 pt-2 text-[13px] text-muted-foreground">{chat ? 'Nothing in this chat has' : 'No draft has'} "{find}".</p>}
          </div>
        ) : nothing ? (
          <p className="mt-7 ml-1 max-w-[46ch] text-sm text-pretty text-muted-foreground">This chat has nothing to open yet. What Anukri reads, finds and writes comes here.</p>
        ) : (
          <>
            {findings.length + ideas.length + drafts.length + files.length > 0 && (
              <>
                <h3 className="mt-7.5 mb-2.5 ml-1 text-[13px] font-medium text-muted-foreground">Open</h3>
                <div className="grid grid-cols-3 gap-2.5 @max-md/new:grid-cols-2">
                  {findings.length > 0 && (
                    <Card icon={ListPlus} title="Work notes" end={findings.length} onOpen={() => openTab('notes')}>
                      <span className="block px-2.5 pt-2.25">
                        {last.map((f) => (
                          <span key={f.id} className="line-clamp-2">
                            {f.n && <span className="font-medium text-foreground">{f.place.match(/(p\.|part) \d+/)?.[0]} </span>}
                            {f.said}
                          </span>
                        ))}
                      </span>
                    </Card>
                  )}
                  {ideas.length > 0 && (
                    <Card icon={GraphIcon} title="Graph" end={ideas.length} onOpen={() => openTab('graph')}>
                      <SmallGraph nodes={ideas} edges={edges} />
                    </Card>
                  )}
                  {drafts.slice(0, 7).map((d) => (
                    <Card key={d.id} icon={DraftsIcon} title={d.title} paper onOpen={() => openDraft({ id: d.id })}>
                      <span className="block px-2.5 pt-2.25 whitespace-pre-wrap">{d.excerpt.replace(/^#+ /gm, '')}</span>
                    </Card>
                  ))}
                  {files.slice(0, 4).map((f, i) => (
                    <Card key={`${f.id}-${i}`} icon={FILE_ICON[f.format]} title={fileName(f)} paper onOpen={() => openFile({ id: f.id, name: fileName(f), made: f })}>
                      <span className="block px-2.5 pt-2.25 whitespace-pre-wrap">{f.content.slice(0, 400).replace(/^#+ /gm, '')}</span>
                    </Card>
                  ))}
                </div>
              </>
            )}
            {docs.length > 0 && (
              <>
                <h3 className="mt-7.5 mb-2.5 ml-1 text-[13px] font-medium text-muted-foreground">Documents</h3>
                <div className="-mx-2">
                  <FirstDocs docs={docs} />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
