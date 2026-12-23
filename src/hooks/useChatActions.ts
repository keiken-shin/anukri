import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useConfirmStore } from '@/stores/confirmStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import type { Session } from '@/types';

/** Move, archive or delete one chat or many. */
export function useChatActions() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { updateSession, deleteSession } = useSessionStore();
  const confirm = useConfirmStore((s) => s.confirm);
  const leave = (chats: Session[]) => chats.some((c) => pathname === `/chat/${c.id}`) && navigate('/chat');

  /** True when it was done; false when the person said no. */
  const attempt = (what: string, run: () => Promise<boolean>) =>
    run().catch((e) => {
      toast.error(what, { description: String(e) });
      return false;
    });

  const move = (chats: Session[], to: string) =>
    attempt(chats.length > 1 ? 'Could not move the chats' : 'Could not move the chat', async () => {
      const { projects } = useProjectStore.getState();
      const moving = chats.filter((c) => (c.project_id ?? '') !== to);
      if (moving.length === 0) return true;
      const target = projects.find((p) => p.id === to);
      const from = projects.filter((p) => moving.some((c) => c.project_id === p.id));
      const isolated = from.filter((p) => p.isolated);
      const [it, this_one] = moving.length > 1 ? ['them', 'these'] : ['it', 'this one'];
      if (isolated.length > 0) {
        const yes = await confirm({
          title: `Move ${it} out of ${isolated.map((p) => p.name).join(' and ')}?`,
          message: `${isolated.map((p) => p.name).join(' and ')} ${isolated.length > 1 ? 'are' : 'is'} isolated. ${target?.isolated ? `After the move, only the chats in ${target.name} can use what is in ${this_one}.` : `After the move, your other chats can use what is in ${this_one}.`}`,
          confirmText: 'Move',
          kind: 'info',
        });
        if (!yes) return false;
      }
      for (const c of moving) await updateSession(c.id, { project_id: to });
      const what = moving.length > 1 ? `${moving.length} chats moved` : 'Moved';
      toast(target ? `${what} to ${target.name}` : `${what} out of ${from.length === 1 ? from[0].name : 'their workspaces'}`, {
        description:
          target?.isolated && moving.some((c) => !isolated.some((p) => p.id === c.project_id))
            ? `What Anukri already learned from ${it} stays with your other chats.`
            : undefined,
      });
      return true;
    });

  const archive = (chats: Session[], archived: boolean) =>
    attempt(archived ? 'Could not archive' : 'Could not take it out of the archive', async () => {
      const changed = chats.filter((c) => !!c.archived !== archived);
      for (const c of changed) await updateSession(c.id, { archived });
      const many = changed.length > 1;
      if (!archived) {
        toast(many ? `${changed.length} chats are back` : `"${changed[0]?.title}" is back`);
        return true;
      }
      leave(changed);
      toast(many ? `${changed.length} chats archived` : 'Chat archived', {
        description: `You find ${many ? 'them' : 'it'} in the Archive, and in Search.`,
        action: {
          label: 'Undo',
          onClick: () => changed.forEach((c) => void updateSession(c.id, { archived: false })),
        },
      });
      return true;
    });

  const remove = (chats: Session[]) =>
    attempt(chats.length > 1 ? 'Could not delete the chats' : 'Could not delete the chat', async () => {
      const many = chats.length > 1;
      const yes = await confirm({
        title: many ? `Delete ${chats.length} chats?` : `Delete "${chats[0].title}"?`,
        message: many
          ? 'The chats and all their messages are deleted. You cannot undo this. To only put them away, archive them.'
          : 'The chat and all its messages are deleted. You cannot undo this. To only put it away, archive it.',
        kind: 'danger',
      });
      if (!yes) return false;
      for (const c of chats) await deleteSession(c.id);
      leave(chats);
      return true;
    });

  return { move, archive, remove };
}
