import type { ReactElement } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArchiveIcon, Pencil, Pin, PinOff, Plus, RestoreIcon, Settings, Trash2 } from '@/components/icons';
import { ItemMenu } from '@/components/common/ItemMenu';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useComposerStore } from '@/stores/composerStore';
import { useProjectStore } from '@/stores/projectStore';
import type { Project } from '@/types';
import { deleteWorkspace } from './deleteWorkspace';

/** Everything that can be done with a workspace, the same wherever it is listed (T8.10). */
export function WorkspaceMenu({ workspace: w, trigger, onRename }: { workspace: Project; trigger: ReactElement; onRename: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const updateProject = useProjectStore((s) => s.updateProject);
  const leave = () => pathname === `/workspaces/${w.id}` && navigate('/workspaces');

  const failed = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });

  const archive = async (archived: boolean) => {
    await updateProject(w.id, { archived });
    if (!archived) return void toast(`${w.name} is back`);
    leave();
    toast(`${w.name} archived`, {
      description: 'Its chats, files and notes are kept with it.',
      action: { label: 'Undo', onClick: () => void updateProject(w.id, { archived: false }) },
    });
  };

  return (
    <ItemMenu trigger={trigger}>
      {(later) => (
        <>
          {!w.archived && (
            <>
              <DropdownMenuItem
                onSelect={later(() => {
                  navigate(`/workspaces/${w.id}`);
                  useComposerStore.getState().focus();
                })}
              >
                <Plus />
                New chat here
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => updateProject(w.id, { is_pinned: !w.is_pinned }).catch(failed('Could not pin the workspace'))}>
                {w.is_pinned ? <PinOff /> : <Pin />}
                {w.is_pinned ? 'Unpin' : 'Pin to the top'}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={later(onRename)}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={later(() => navigate(`/workspaces/${w.id}?settings=1`))}>
            <Settings />
            Settings
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => archive(!w.archived).catch(failed('Could not archive the workspace'))}>
            {w.archived ? <RestoreIcon /> : <ArchiveIcon />}
            {w.archived ? 'Take out of the archive' : 'Archive'}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => deleteWorkspace(w, leave).catch(failed('Could not delete the workspace'))}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </>
      )}
    </ItemMenu>
  );
}
