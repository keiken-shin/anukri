import type { ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ArchiveIcon, GitBranch, ListChecks, ListPlus, Pencil, Pin, PinOff, RestoreIcon, Trash2, WorkspaceIcon } from '@/components/icons';
import { ItemMenu } from '@/components/common/ItemMenu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { useChatActions } from '@/hooks/useChatActions';
import { useProjectStore } from '@/stores/projectStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useSessionStore } from '@/stores/sessionStore';
import { MoveTargets } from './MoveTargets';
import { threadOf } from '@/utils/thread';
import type { Message, Session } from '@/types';

/** Everything that can be done with a chat, the same wherever it is listed (T8.10). */
export function ChatMenu({
  chat,
  trigger,
  align,
  onRename,
  onAddStep,
  shown,
}: {
  chat: Session;
  trigger: ReactElement;
  align?: 'start' | 'end';
  onRename: () => void;
  /** Only on the chat itself, where the plan is on the screen. */
  onAddStep?: () => void;
  /** The messages on the screen. A list does not know them, and takes the newest version of each. */
  shown?: Message[];
}) {
  const navigate = useNavigate();
  const projects = useProjectStore((s) => s.projects);
  const { updateSession, forkSession } = useSessionStore();
  const { move, archive, remove } = useChatActions();

  const failed = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });

  const fork = async () => {
    const path = shown ?? threadOf(await invoke<Message[]>('get_messages', { sessionId: chat.id })).path;
    navigate(`/chat/${await forkSession(chat.id, path.map((m) => m.id))}`);
  };

  return (
    <ItemMenu trigger={trigger} align={align}>
      {(later) => (
        <>
          {!chat.archived && (
            <DropdownMenuItem onSelect={() => updateSession(chat.id, { is_pinned: !chat.is_pinned }).catch(failed('Could not pin the chat'))}>
              {chat.is_pinned ? <PinOff /> : <Pin />}
              {chat.is_pinned ? 'Unpin' : 'Pin'}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={later(onRename)}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          {onAddStep && (
            <DropdownMenuItem onSelect={later(onAddStep)}>
              <ListPlus />
              Add a plan step
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => fork().catch(failed('Could not fork the chat'))}>
            <GitBranch />
            Fork
          </DropdownMenuItem>
          {projects.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <WorkspaceIcon />
                Move to
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent collisionPadding={8} className="max-h-80 w-52 overflow-y-auto">
                <MoveTargets chats={[chat]} onMove={(to) => void move([chat], to)} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {!onAddStep && (
            <DropdownMenuItem onSelect={() => useSelectionStore.getState().toggle(chat.id)}>
              <ListChecks />
              Select
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void archive([chat], !chat.archived)}>
            {chat.archived ? <RestoreIcon /> : <ArchiveIcon />}
            {chat.archived ? 'Take out of the archive' : 'Archive'}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => void remove([chat])}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </>
      )}
    </ItemMenu>
  );
}
