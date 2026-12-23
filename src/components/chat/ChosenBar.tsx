import { useEffect } from 'react';
import { ArchiveIcon, RestoreIcon, Trash2, WorkspaceIcon, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useChatActions } from '@/hooks/useChatActions';
import { useProjectStore } from '@/stores/projectStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useSessionStore } from '@/stores/sessionStore';
import { MoveTargets } from './MoveTargets';

/** What to do with the chosen chats, at the bottom of the side bar (T8.14). */
export function ChosenBar({ ids }: { ids: string[] }) {
  const clear = useSelectionStore((s) => s.clear);
  const chats = useSessionStore((s) => s.sessions).filter((s) => ids.includes(s.id));
  const anyWorkspace = useProjectStore((s) => s.projects.length > 0);
  const { move, archive, remove } = useChatActions();
  const none = chats.length === 0;
  const allArchived = !none && chats.every((c) => c.archived);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // A menu or a question that is open closes first.
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=menu],[role=alertdialog],[role=dialog]')) clear();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [clear]);

  const then = (done: Promise<boolean>) => void done.then((yes) => yes && clear());

  return (
    <div role="toolbar" aria-label="Chosen chats" className="flex flex-col gap-1.5 p-1">
      <div className="flex items-center justify-between pl-1.5">
        <span className="text-sm font-medium" role="status">
          {none ? 'Choose chats' : `${chats.length} chosen`}
        </span>
        <Button variant="ghost" size="icon-sm" onClick={clear} aria-label="Stop choosing" title="Stop choosing (Esc)" className="text-muted-foreground">
          <X />
        </Button>
      </div>
      <div className="flex gap-1.5">
        {anyWorkspace && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={none} className="flex-1 px-2" title="Move to a workspace">
                <WorkspaceIcon />
                Move
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="max-h-80 w-52 overflow-y-auto">
              <MoveTargets chats={chats} onMove={(to) => then(move(chats, to))} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button
          variant="outline"
          size="icon-sm"
          disabled={none}
          onClick={() => then(archive(chats, !allArchived))}
          aria-label={allArchived ? 'Take out of the archive' : 'Archive'}
          title={allArchived ? 'Take out of the archive' : 'Archive'}
        >
          {allArchived ? <RestoreIcon /> : <ArchiveIcon />}
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={none}
          onClick={() => then(remove(chats))}
          aria-label="Delete"
          title="Delete"
          className="text-destructive hover:text-destructive"
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}
