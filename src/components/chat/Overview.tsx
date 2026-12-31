import { useEffect, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ChevronRight, DraftsIcon, Folder, ListPlus, MemoryIcon, OverviewIcon, Pencil } from '@/components/icons';
import { linesOf } from '@/components/memory/lines';
import type { Block } from '@/components/memory/MemoryBlocks';
import { DOCS_SHOWN, Dot, FirstDocs, Row } from '@/components/tabs/parts';
import { SettingsDialog } from '@/components/workspace/SettingsDialog';
import { useThings } from '@/services/things';
import { pagesRead, useTasks, useWork } from '@/services/work';
import { usePanelStore } from '@/stores/panelStore';
import { useProjectStore } from '@/stores/projectStore';
import { useRunStore } from '@/stores/runStore';
import { paneShown, sideBySide, tabsHere, useUiStore } from '@/stores/uiStore';
import type { Project } from '@/types';
import { FILE_ICON, fileName } from './FileCard';
import { Plan } from './Plan';

/** There is something to show, and nothing on the main screen shows it already. */
export function useHasOverview(): boolean {
  const { chat, projectId, docs, findings, drafts, files } = useThings();
  const tasks = useTasks(chat).length;
  const adding = useUiStore((s) => s.addingStep);
  return !!chat && (adding || !!projectId || docs.length + findings.length + drafts.length + files.length + tasks > 0);
}

/** It is on the screen now. An empty one only when the person asked for it. The tabs come first where there is no room for both. */
export function useOverviewShown(): boolean {
  const has = useHasOverview();
  const wanted = usePanelStore((s) => s.overview);
  usePanelStore((s) => s.at);
  const asked = useUiStore((s) => !!tabsHere(s).asked);
  return useUiStore((s) => !paneShown(s) || (sideBySide(s) && !s.wide)) && (has || asked) && wanted;
}

function Head({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="mb-1 flex min-h-6 items-center px-2.5 text-[13px]">
      <h3 className="min-w-0 truncate font-medium">{children}</h3>
      {end && <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{end}</span>}
    </div>
  );
}

/** What the workspace gives to each of its chats. It is nowhere else in a chat, and it lasts, so it is on top. */
function Lasting({ workspace }: { workspace: Project }) {
  const [notes, setNotes] = useState(0);
  const [settings, setSettings] = useState(false);
  const learned = useRunStore((s) => s.learned);
  const looking = useUiStore((s) => s.notes);
  useEffect(() => {
    let live = true;
    invoke<Block[]>('get_memory_blocks', { sessionId: null, projectId: workspace.id })
      .then((b) => live && setNotes(b.reduce((n, x) => n + linesOf(x.content).length, 0)))
      .catch((e) => console.error('Could not count the notes:', e));
    return () => {
      live = false;
    };
  }, [workspace.id, learned, looking]);
  const root = workspace.workspace_root;
  const cut = root ? Math.max(root.lastIndexOf('\\'), root.lastIndexOf('/')) : -1;
  return (
    <section aria-label="Workspace">
      <Head>{workspace.name}</Head>
      {root && (
        <Row icon={Folder} title={root} end={root.slice(0, cut) || undefined} onClick={() => invoke('show_in_folder', { path: root }).catch((e) => toast.error('Could not open the folder', { description: String(e) }))}>
          {root.slice(cut + 1) || root}
        </Row>
      )}
      <Row icon={Pencil} title={workspace.instructions || 'Tell Anukri how to work in all chats of this workspace'} end={workspace.instructions?.trim() ? 'Change' : 'Add'} onClick={() => setSettings(true)}>
        Instructions
      </Row>
      <Row icon={MemoryIcon} title="What Anukri keeps in mind in this workspace" end={notes || undefined} onClick={() => useUiStore.getState().openNotes(workspace.id)}>
        Notes
      </Row>
      {settings && <SettingsDialog workspace={workspace} onClose={() => setSettings(false)} />}
    </section>
  );
}

/**
 * The overview at the right of a chat (T11.49). One rule: nothing that the main
 * screen shows already, such as the model, the web and what happens now.
 */
export function Overview() {
  const { chat, projectId, docs, findings, drafts, files } = useThings();
  const workspace = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const tasks = useTasks(chat).length;
  const adding = useUiStore((s) => s.addingStep);
  const news = useUiStore((s) => tabsHere(s).news);
  const { openTab, openDraft, openFile } = useUiStore.getState();
  const has = useHasOverview();
  return (
    <aside
      aria-label="Overview"
      data-overview
      className="soft-over w-76 shrink-0 overflow-y-auto rounded-lg border border-border bg-card pt-1.5 pb-3.5 shadow-sm [&>section]:px-2 [&>section]:pt-3.5 [&>section]:pb-3 [&>section+section]:border-t"
    >
      {!has && (
        <div className="flex min-h-full flex-col items-center justify-center gap-2.5 px-8 text-center">
          <OverviewIcon className="size-5 text-muted-foreground" />
          <p className="text-[13px] leading-relaxed text-balance text-muted-foreground">Nothing here yet. The plan, your documents and what Anukri makes will show here.</p>
        </div>
      )}
      {chat && workspace && <Lasting workspace={workspace} />}
      {chat && (tasks > 0 || adding) && <Plan sessionId={chat} />}
      {has && docs.length > 0 && (
        <section aria-label="Documents">
          <Head end={docs.length > DOCS_SHOWN && `${docs.filter((d) => d.whole).length} of ${docs.length} read`}>Documents</Head>
          <FirstDocs docs={docs} />
        </section>
      )}
      {has && drafts.length + files.length + findings.length > 0 && (
        <section aria-label="Outputs">
          <Head>Outputs</Head>
          {drafts.map((d) => (
            <Row
              key={d.id}
              icon={DraftsIcon}
              title={d.title}
              onClick={() => openDraft({ id: d.id })}
              end={
                <>
                  {news.includes(d.id) && <Dot />}
                  version {d.latest}
                </>
              }
            >
              {d.title}
            </Row>
          ))}
          {files.map((f, i) => (
            <Row key={`${f.id}-${i}`} icon={FILE_ICON[f.format]} title={fileName(f)} onClick={() => openFile({ id: f.id, name: fileName(f), made: f })}>
              {fileName(f)}
            </Row>
          ))}
          {findings.length > 0 && (
            <Row icon={ListPlus} end={findings.length} onClick={() => openTab('notes')}>
              Work notes
            </Row>
          )}
        </section>
      )}
    </aside>
  );
}

/** One thin line above the message box, while Anukri works and the overview is not on the screen. */
export function WorkLine({ sessionId, activity }: { sessionId: string; activity: string }) {
  const shown = useOverviewShown();
  const has = useHasOverview();
  const work = useWork(sessionId);
  const tasks = useTasks(sessionId).filter((t) => t.status !== 'dropped');
  const pages = pagesRead(work.reads);
  if (shown || !has || (!pages && tasks.length === 0)) return null;
  const steps = tasks.length > 0 && `${tasks.filter((t) => t.status === 'done').length} of ${tasks.length} steps done`;
  return (
    <button
      type="button"
      onClick={() => useUiStore.getState().showOverview()}
      title="Show the overview"
      className="flex h-7 w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <OverviewIcon className="size-3.75 shrink-0" />
      <span className="truncate tabular-nums">{[activity, pages, steps].filter(Boolean).join(', ')}</span>
      <ChevronRight className="ml-auto size-3.5 shrink-0" />
    </button>
  );
}
