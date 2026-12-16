import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderKanban, MessageSquare } from 'lucide-react';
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

/** Ctrl+K: find a project or a chat by name or by what was said in it. */
export function SearchDialog() {
  const { searchOpen, closeSearch } = useUiStore();
  const { sessions, searchSessions } = useSessionStore();
  const { projects, searchProjects } = useProjectStore();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ projects: Project[]; sessions: Session[] }>({ projects: [], sessions: [] });

  // The database searches message text too, so the list is not filtered here.
  useEffect(() => {
    if (!searchOpen) return;
    const q = query.trim();
    if (!q) {
      setFound({ projects: projects.slice(0, 3), sessions: sessions.slice(0, 6) });
      return;
    }
    let stale = false;
    Promise.all([searchProjects(q), searchSessions(q)]).then(([p, s]) => {
      if (!stale) setFound({ projects: p.slice(0, 4), sessions: s.slice(0, 8) });
    });
    return () => {
      stale = true;
    };
  }, [searchOpen, query, projects, sessions, searchProjects, searchSessions]);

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
        <DialogDescription className="sr-only">Find a project or a chat</DialogDescription>
        <Command
          shouldFilter={false}
          className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2.5"
        >
          <CommandInput value={query} onValueChange={setQuery} placeholder="Search projects and chats" />
          <CommandList className="max-h-96">
            <CommandEmpty>No results for "{query}"</CommandEmpty>
            {found.projects.length > 0 && (
              <CommandGroup heading={label ? `${label} projects` : 'Projects'}>
                {found.projects.map((p) => (
                  <CommandItem key={p.id} value={`project-${p.id}`} onSelect={() => go(`/projects/${p.id}`)}>
                    <FolderKanban />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{p.name}</div>
                      {p.description && (
                        <div className="truncate text-xs text-muted-foreground">{truncate(p.description, 80)}</div>
                      )}
                    </div>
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
                      {s.preview && parseThinking(s.preview).content.trim() && (
                      <div className="truncate text-xs text-muted-foreground">{truncate(parseThinking(s.preview).content.trim(), 80)}</div>
                    )}
                    </div>
                  </CommandItem>
                ))}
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
