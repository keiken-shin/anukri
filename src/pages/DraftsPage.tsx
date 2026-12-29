import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare, MoreHorizontal, Search, SquarePen, Trash2 } from '@/components/icons';
import { toast } from 'sonner';
import { Nothing, Page, PageHeader } from '@/components/common/Page';
import { ItemMenu } from '@/components/common/ItemMenu';
import { CheckTextButton } from '@/components/drafts/CheckText';
import { DraftThumb } from '@/components/drafts/DraftThumb';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { KINDS, kindName } from '@/components/drafts/kinds';
import { useConfirmStore } from '@/stores/confirmStore';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import { formatRelativeTime } from '@/utils';
import { hold } from '@/utils/softly';

const ALL = 'all';

/**
 * T7.10. Every draft, apart from the chats that made them: open one beside
 * the list, take it into a new chat, or delete it. A draft outlives its chat.
 */
export function DraftsPage() {
  const navigate = useNavigate();
  const projects = useProjectStore((s) => s.projects);
  const openDraft = useUiStore((s) => s.openDraft);
  const openId = useUiStore((s) => s.draft?.id ?? null);
  // A run that writes a version moves that draft to the top.
  const revisions = useDraftStore((s) => s.revision);

  const [project, setProject] = useState(ALL);
  const [kind, setKind] = useState(ALL);
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setQuery(typed.trim()), 200);
    return () => clearTimeout(t);
  }, [typed]);

  useEffect(() => {
    let live = true;
    hold(invoke<Draft[]>('list_drafts', {
      projectId: project === ALL ? null : project,
      kind: kind === ALL ? null : kind,
      query: query || null,
    })).then((d) => live && setDrafts(d));
    return () => {
      live = false;
    };
  }, [project, kind, query, revisions, reload]);

  const useInNewChat = async (d: Draft) => {
    const session = await useSessionStore.getState().createSession(d.title, undefined, d.project_id ?? undefined);
    await invoke('link_draft', { sessionId: session.id, draftId: d.id });
    navigate(`/chat/${session.id}`);
    openDraft({ id: d.id });
  };

  const remove = async (d: Draft) => {
    const yes = await useConfirmStore.getState().confirm({
      title: `Delete "${d.title}"?`,
      message: 'The draft and all its versions are deleted. You cannot undo this.',
      confirmText: 'Delete',
      kind: 'danger',
    });
    if (!yes) return;
    try {
      await invoke('delete_draft', { id: d.id });
      if (useUiStore.getState().draft?.id === d.id) useUiStore.getState().closeDraft();
      setReload((n) => n + 1);
    } catch (e) {
      toast.error('Could not delete the draft', { description: String(e) });
    }
  };

  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name;
  const filtered = project !== ALL || kind !== ALL || query !== '';

  return (
    <Page>
      <PageHeader
        title="Drafts"
        description="The longer things you and Anukri wrote, with every version kept. A draft stays, even when you delete its chat."
        actions={<CheckTextButton workspaceId={project === ALL ? undefined : project} />}
      />

      {(filtered || typed || !!drafts?.length) && (
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 basis-48">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Search drafts"
            aria-label="Search titles and text"
            className="pl-9"
          />
        </div>
        {/* The two lists move as a pair: when the panel is open beside the
            list there is no room for three in a row, and one dropdown alone
            on a second line looks like a mistake. */}
        <div className="flex flex-wrap gap-2">
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-36" aria-label="Kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All kinds</SelectItem>
              {Object.entries(KINDS).map(([k, spec]) => (
                <SelectItem key={k} value={k}>
                  {spec.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {projects.length > 0 && (
            <Select value={project} onValueChange={setProject}>
              <SelectTrigger className="w-44" aria-label="Workspace">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All workspaces</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      )}

      {drafts === null ? null : drafts.length === 0 ? (
        <Nothing>
          {filtered
            ? 'No drafts match.'
            : 'No drafts yet. Ask for something longer, such as a report or a page, and you find it here.'}
        </Nothing>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(12.5rem,100%),1fr))] gap-x-5 gap-y-7">
          {drafts.map((d) => {
            const where = projectName(d.project_id);
            return (
              <li key={d.id} className="group/tile relative min-w-0 rounded-xl">
                <DraftThumb draft={d} active={openId === d.id} />
                <button
                  type="button"
                  onClick={() => openDraft({ id: d.id })}
                  title={d.origin_title ? `From "${d.origin_title}"` : d.latest_change}
                  className="mt-2.5 block w-full cursor-pointer truncate px-0.5 text-left text-sm font-medium outline-none after:absolute after:-inset-1.5 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                >
                  {d.title}
                </button>
                <p className="truncate px-0.5 text-xs text-muted-foreground">
                  {[kindName(d), `${formatRelativeTime(d.updated_at)} ago`, d.latest > 1 && `Version ${d.latest}`, where].filter(Boolean).join(' · ')}
                </p>
                <ItemMenu
                  trigger={
                    <Button
                      variant="secondary"
                      size="icon-sm"
                      aria-label={`More for ${d.title}`}
                      className="absolute top-2 right-2 z-10 bg-card opacity-0 shadow-sm transition-opacity group-hover/tile:opacity-100 hover:bg-accent focus-visible:opacity-100 aria-expanded:opacity-100"
                    >
                      <MoreHorizontal />
                    </Button>
                  }
                >
                  {() => (
                    <>
                      {d.origin_session_id && (
                        <DropdownMenuItem onSelect={() => navigate(`/chat/${d.origin_session_id}`)}>
                          <MessageSquare />
                          Open the chat
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => useInNewChat(d)}>
                        <SquarePen />
                        Use in a new chat
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => remove(d)}>
                        <Trash2 />
                        Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </ItemMenu>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
