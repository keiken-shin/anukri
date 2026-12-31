import { Activity as Keep, Suspense, useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DraftsIcon, FileText, Folder, GraphIcon, ListPlus, Plus, SoundIcon, X, type Icon } from '@/components/icons';
import { FileView } from '@/components/files/FileView';
import { shapeOf } from '@/services/fileText';
import { useThings } from '@/services/things';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import { isChat, tabsHere, useUiStore } from '@/stores/uiStore';
import { keyOf, type Tab } from '@/stores/tabs';
import { cn } from '@/utils';
import { part } from '@/utils/softly';
import { DocsTab } from './DocsTab';
import { NewTab } from './NewTab';
import { Dot } from './parts';
import { OpenMenu, PlaceMenu } from './TabMenus';
import { WorkNotes } from './WorkNotes';

// These two are large. They load the first time they are opened, not with the app.
const DraftView = part(() => import('@/components/drafts/DraftView').then((m) => m.DraftView));
const ChatGraph = part(() => import('@/components/graph/ChatGraph').then((m) => m.ChatGraph));

const NAMED: Record<'new' | 'notes' | 'graph' | 'docs', { title: string; icon: Icon }> = {
  new: { title: 'New tab', icon: Plus },
  notes: { title: 'Work notes', icon: ListPlus },
  graph: { title: 'Graph', icon: GraphIcon },
  docs: { title: 'Documents', icon: Folder },
};

/** The title of a draft. The lists have it, or it is asked for: a draft of another chat can be open too. */
function useDraftTitle(id: string | undefined): string {
  const listed = useThings((s) => s.drafts.find((d) => d.id === id)?.title);
  const revision = useDraftStore((s) => (id ? s.revision[id] : 0));
  const [asked, setAsked] = useState('');
  useEffect(() => {
    if (!id || listed) return;
    let live = true;
    invoke<Draft>('get_draft', { id }).then((d) => live && setAsked(d.title), () => {});
    return () => {
      live = false;
    };
  }, [id, listed, revision]);
  return listed ?? (asked || 'Draft');
}

function TabName({ tab, front }: { tab: Tab; front: boolean }) {
  const { pickTab, shutTab, moveTab } = useUiStore.getState();
  const draftTitle = useDraftTitle(tab.kind === 'draft' ? tab.draft.id : undefined);
  const { title, icon: Sign } =
    tab.kind === 'draft' ? { title: draftTitle, icon: DraftsIcon } : tab.kind === 'file' ? { title: tab.file.name, icon: shapeOf(tab.file.name) === 'sound' ? SoundIcon : FileText } : NAMED[tab.kind];
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  // All of it, also its X, when there are more tabs than room.
  useEffect(() => {
    if (front) box.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [front, title]);

  const held = (e: DragEvent) => e.dataTransfer.types.includes(TAB_TYPE);
  return (
    <div
      ref={box}
      role="tab"
      id={tab.id}
      aria-label={title}
      aria-selected={front}
      aria-controls={`${tab.id}-body`}
      tabIndex={front ? 0 : -1}
      title={title}
      draggable
      onClick={() => pickTab(tab.id)}
      onAuxClick={(e) => e.button === 1 && shutTab(tab.id)}
      // Else a middle click starts to scroll the page.
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        const all = [...(box.current!.parentElement?.querySelectorAll<HTMLElement>('[role=tab]') ?? [])];
        if (by) {
          const next = all[(all.indexOf(box.current!) + by + all.length) % all.length];
          pickTab(next.id);
          next.focus();
        } else if (e.key === 'Delete') shutTab(tab.id);
        else if (e.key === 'Enter' || e.key === ' ') pickTab(tab.id);
        else return;
        e.preventDefault();
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData(TAB_TYPE, tab.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        if (!held(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!held(e)) return;
        e.preventDefault();
        moveTab(e.dataTransfer.getData(TAB_TYPE), tab.id);
      }}
      className={cn(
        'group/tab relative flex h-8 max-w-50 min-w-20 cursor-pointer items-center gap-1.75 rounded-[9px] pl-2.5 text-[13px] transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        'starting:max-w-0 starting:opacity-0 [transition-property:background-color,color,max-width,opacity] duration-200',
        front ? 'shrink-0 bg-accent pr-1.75 font-medium text-foreground' : 'pr-2.75 text-muted-foreground hover:bg-accent/65 hover:text-foreground',
        over && 'before:absolute before:inset-y-1.5 before:-left-0.5 before:w-0.5 before:rounded-full before:bg-primary',
      )}
    >
      <Sign className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{title}</span>
      {tab.dot && <Dot />}
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Close ${title}`}
        title="Close"
        onClick={(e) => {
          e.stopPropagation();
          shutTab(tab.id);
        }}
        className={cn(
          'grid size-5 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-foreground/13 hover:opacity-100',
          front ? 'opacity-75' : 'absolute right-1.25 bg-accent opacity-0 shadow-[-8px_0_8px_var(--accent)] group-hover/tab:opacity-100',
        )}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

const TAB_TYPE = 'application/x-anukri-tab';

function Body({ tab }: { tab: Tab }) {
  const chat = useThings((s) => s.chat);
  if (tab.kind === 'file') return <FileView tab={tab} />;
  if (tab.kind === 'draft') return <DraftView tab={tab} />;
  if (tab.kind === 'graph') return <ChatGraph sessionId={chat} />;
  if (tab.kind === 'notes') return <WorkNotes />;
  if (tab.kind === 'docs') return <DocsTab />;
  return <NewTab />;
}

/**
 * The tabs beside a page (T11.49): drafts, files, sources, work notes and the
 * graph, as many as the person opens. `end`: the window buttons, in the window
 * of their own.
 */
export function TabsPane({ style, className, end }: { style?: CSSProperties; className?: string; end?: ReactNode }) {
  const { tabs, on } = useUiStore(tabsHere);
  const chat = useUiStore((s) => isChat(s.place));
  const row = useRef<HTMLDivElement>(null);
  // With less room, the open tab stays in view.
  useEffect(() => {
    const watch = new ResizeObserver(() => row.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }));
    watch.observe(row.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <section aria-label="Tabs" data-pane style={style} className={cn('soft-panel flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm', className)}>
      {/* As high as the head of the chat beside it, so the two lines meet. */}
      <div data-tauri-drag-region={end ? true : undefined} className={cn('flex h-14 shrink-0 items-center gap-1 border-b pl-2', !end && 'pr-2')}>
        <div ref={row} role="tablist" aria-label="Open tabs" className="flex min-w-0 gap-0.75 overflow-x-auto p-0.5 [scrollbar-width:none]">
          {tabs.map((t) => (
            <TabName key={t.id} tab={t} front={t.id === on} />
          ))}
        </div>
        {chat && <OpenMenu />}
        <span data-tauri-drag-region={end ? true : undefined} className="h-full min-w-1.5 flex-1" />
        <PlaceMenu />
        {end}
      </div>
      {tabs.length === 0 ? (
        <NewTab />
      ) : (
        tabs.map((t) => (
          // A tab in the back keeps its place on the page, and does nothing.
          <Keep key={`${t.id} ${keyOf(t)}`} mode={t.id === on ? 'visible' : 'hidden'}>
            <div role="tabpanel" id={`${t.id}-body`} aria-labelledby={t.id} className="flex min-h-0 flex-1 flex-col">
              <Suspense fallback={null}>
                <Body tab={t} />
              </Suspense>
            </div>
          </Keep>
        ))
      )}
    </section>
  );
}
