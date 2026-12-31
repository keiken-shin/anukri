import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { WorkspaceIcon, MessageSquare } from '@/components/icons';
import { kindOf } from '@/components/drafts/kinds';
import type { Draft } from '@/stores/draftStore';
import { useUiStore } from '@/stores/uiStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useProjectStore } from '@/stores/projectStore';
import { parseThinking, truncate } from '@/utils';
import type { Session, Project } from '@/types';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';

/** Ctrl+K: find a workspace, a chat or a draft, by name or by what is in it. */
/** The first words of the last answer. One that failed says nothing about the chat. */
const shownPreview = (s: Session) => {
  const text = parseThinking(s.preview ?? '').content.trim();
  return text.startsWith('Error:') ? '' : text;
};

const Archived = () => <span className="ml-auto shrink-0 text-xs text-muted-foreground">Archived</span>;

export function SearchDialog() {
  const { searchOpen, closeSearch } = useUiStore();
  const { sessions, searchSessions } = useSessionStore();
  const { projects, searchProjects } = useProjectStore();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  // cmdk keeps its highlight on a row that is no longer listed when results
  // arrive late, and then Enter does nothing. So the first row is picked here.
  const [picked, setPicked] = useState('');
  const [found, setFound] = useState<{ projects: Project[]; sessions: Session[]; drafts: Draft[] }>({
    projects: [],
    sessions: [],
    drafts: [],
  });

  // The database searches message text too, so the list is not filtered here.
  useEffect(() => {
    if (!searchOpen) return;
    const q = query.trim();
    if (!q) {
      setFound({ projects: projects.filter((p) => !p.archived).slice(0, 3), sessions: sessions.filter((s) => !s.archived).slice(0, 6), drafts: [] });
      return;
    }
    let stale = false;
    const drafts = invoke<Draft[]>('list_drafts', { projectId: null, kind: null, query: q });
    Promise.all([searchProjects(q), searchSessions(q), drafts]).then(([p, s, d]) => {
      if (!stale) setFound({ projects: p.slice(0, 4), sessions: s.slice(0, 8), drafts: d.slice(0, 4) });
    });
    return () => {
      stale = true;
    };
  }, [searchOpen, query, projects, sessions, searchProjects, searchSessions]);

  useEffect(() => {
    const [p, s, d] = [found.projects[0], found.sessions[0], found.drafts[0]];
    setPicked(p ? `project-${p.id}` : s ? `chat-${s.id}` : d ? `draft-${d.id}` : '');
  }, [found]);

  useEffect(() => {
    if (!searchOpen) setQuery('');
  }, [searchOpen]);

  // Ctrl+K / Cmd+K opens and closes it from anywhere.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        useUiStore.getState().toggleSearch();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const go = (path: string) => {
    closeSearch();
    navigate(path);
  };

  const label = query.trim() ? undefined : 'Recent';

  return (
    <Dialog open={searchOpen} onOpenChange={(open) => !open && closeSearch()}>
      <DialogContent className="top-[20%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={false}>
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Find a workspace, a chat or a draft</DialogDescription>
        <Command
          shouldFilter={false}
          value={picked}
          onValueChange={setPicked}
          className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2.5"
        >
          <CommandInput value={query} onValueChange={setQuery} placeholder="Search workspaces, chats and drafts" aria-label="Search" />
          <CommandList className="max-h-96">
            <CommandEmpty>No results for "{query}"</CommandEmpty>
            {found.projects.length > 0 && (
              <CommandGroup heading={label ? `${label} workspaces` : 'Workspaces'}>
                {found.projects.map((p) => (
                  <CommandItem key={p.id} value={`project-${p.id}`} onSelect={() => go(`/workspaces/${p.id}`)}>
                    <WorkspaceIcon />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{p.name}</div>
                      {p.description && (
                        <div className="truncate text-xs text-muted-foreground">{truncate(p.description, 80)}</div>
                      )}
                    </div>
                    {p.archived && <Archived />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {found.sessions.length > 0 && (
              <CommandGroup heading={label ? `${label} chats` : 'Chats'}>
                {found.sessions.map((s) => (
                  <CommandItem key={s.id} value={`chat-${s.id}`} onSelect={() => go(`/chat/${s.id}`)}>
                    <MessageSquare />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{s.title}</div>
                      {shownPreview(s) && (
                      <div className="truncate text-xs text-muted-foreground">{truncate(shownPreview(s), 80)}</div>
                    )}
                    </div>
                    {s.archived && <Archived />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {found.drafts.length > 0 && (
              <CommandGroup heading="Drafts">
                {found.drafts.map((d) => {
                  const spec = kindOf(d.kind);
                  return (
                    <CommandItem
                      key={d.id}
                      value={`draft-${d.id}`}
                      onSelect={() => {
                        go('/drafts');
                        useUiStore.getState().openDraft({ id: d.id }, '/drafts');
                      }}
                    >
                      <spec.icon />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{d.title}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {spec.label} · Version {d.latest}
                        </div>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
          <div className="flex items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> open
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> move
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Esc</Kbd> close
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
