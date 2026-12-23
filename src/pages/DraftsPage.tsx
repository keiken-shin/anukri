import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare, MoreHorizontal, Search, SquarePen, Trash2 } from '@/components/icons';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { KINDS, kindOf } from '@/components/drafts/kinds';
import { useConfirmStore } from '@/stores/confirmStore';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import { cn, formatRelativeTime } from '@/utils';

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
    invoke<Draft[]>('list_drafts', {
      projectId: project === ALL ? null : project,
      kind: kind === ALL ? null : kind,
      query: query || null,
    }).then((d) => live && setDrafts(d));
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
    <div className="max-w-4xl px-12 py-12">
      <PageHeader
        label="Workspace"
        title="Drafts"
        description="The longer things the model wrote for you, with every version. A draft stays here when its chat is deleted, and you can take it into any chat."
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 basis-48 sm:max-w-xs">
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
        <div className="flex gap-2">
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
              <SelectTrigger className="w-44" aria-label="Project">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All projects</SelectItem>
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

      {drafts === null ? null : drafts.length === 0 ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          {filtered
            ? 'No drafts match.'
            : 'No drafts yet. When the model writes something longer for you, such as a report or a page, it is kept here.'}
        </div>
      ) : (
        <div className="divide-y divide-border">
          {drafts.map((d) => {
            const spec = kindOf(d.kind);
            const Icon = spec.icon;
            const where = projectName(d.project_id);
            return (
              <div
                key={d.id}
                role="button"
                tabIndex={0}
                onClick={() => openDraft({ id: d.id })}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    openDraft({ id: d.id });
                  }
                }}
                className={cn(
                  '-mx-3 flex cursor-pointer items-center gap-3 rounded-md px-3 py-3 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring',
                  openId === d.id && 'bg-accent',
                )}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{d.title}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {spec.label}
                    {d.language && ` · ${d.language}`} · Version {d.latest}
                    {where && ` · ${where}`} · {d.origin_title ? `from "${d.origin_title}"` : 'from a deleted chat'}
                  </div>
                </div>
                <div className="w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                  {formatRelativeTime(d.updated_at)} ago
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground"
                      aria-label={`More for ${d.title}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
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
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
