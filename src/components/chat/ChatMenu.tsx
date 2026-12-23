import type { ReactElement } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ArchiveIcon, Check, GitBranch, ListPlus, Pencil, Pin, PinOff, RestoreIcon, Trash2, WorkspaceIcon } from '@/components/icons';
import { ItemMenu } from '@/components/common/ItemMenu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { useConfirmStore } from '@/stores/confirmStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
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
  const { pathname } = useLocation();
  const projects = useProjectStore((s) => s.projects);
  const { updateSession, deleteSession, forkSession } = useSessionStore();
  const leave = () => pathname === `/chat/${chat.id}` && navigate('/chat');

  const failed = (what: string) => (e: unknown) => toast.error(what, { description: String(e) });

  const fork = async () => {
    const path = shown ?? threadOf(await invoke<Message[]>('get_messages', { sessionId: chat.id })).path;
    navigate(`/chat/${await forkSession(chat.id, path.map((m) => m.id))}`);
  };

  const move = async (to: string) => {
    const from = projects.find((p) => p.id === chat.project_id);
    const target = projects.find((p) => p.id === to);
    if (from?.isolated) {
      const yes = await useConfirmStore.getState().confirm({
        title: `Move it out of ${from.name}?`,
        message: `${from.name} is isolated. ${target?.isolated ? `After the move, only the chats in ${target.name} can use what is in this one.` : 'After the move, your other chats can use what is in this one.'}`,
        confirmText: 'Move',
        kind: 'info',
      });
      if (!yes) return;
    }
    await updateSession(chat.id, { project_id: to });
    toast(target ? `Moved to ${target.name}` : `Moved out of ${from?.name ?? 'the workspace'}`, {
      description: target?.isolated && !from?.isolated ? 'What Anukri already learned from it stays with your other chats.' : undefined,
    });
  };

  const archive = async (archived: boolean) => {
    await updateSession(chat.id, { archived });
    if (!archived) return void toast(`"${chat.title}" is back`);
    leave();
    toast('Chat archived', {
      description: 'You find it in the Archive, and in Search.',
      action: { label: 'Undo', onClick: () => void updateSession(chat.id, { archived: false }) },
    });
  };

  const remove = async () => {
    const yes = await useConfirmStore.getState().confirm({
      title: `Delete "${chat.title}"?`,
      message: 'The chat and all its messages are deleted. You cannot undo this. To only put it away, archive it.',
      kind: 'danger',
    });
    if (!yes) return;
    await deleteSession(chat.id);
    leave();
  };

  const targets = projects.filter((p) => !p.archived || p.id === chat.project_id);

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
          {targets.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <WorkspaceIcon />
                Move to
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent collisionPadding={8} className="max-h-80 w-52 overflow-y-auto">
                {targets.map((p) => (
                  <DropdownMenuItem
                    key={p.id}
                    disabled={p.id === chat.project_id}
                    onSelect={() => move(p.id).catch(failed('Could not move the chat'))}
                  >
                    <span className="truncate">{p.name}</span>
                    {p.id === chat.project_id && <Check className="ml-auto" />}
                  </DropdownMenuItem>
                ))}
                {chat.project_id && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => move('').catch(failed('Could not move the chat'))}>No workspace</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => archive(!chat.archived).catch(failed('Could not archive the chat'))}>
            {chat.archived ? <RestoreIcon /> : <ArchiveIcon />}
            {chat.archived ? 'Take out of the archive' : 'Archive'}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => remove().catch(failed('Could not delete the chat'))}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </>
      )}
    </ItemMenu>
  );
}
