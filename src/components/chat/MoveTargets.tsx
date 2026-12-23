import { Check } from '@/components/icons';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useProjectStore } from '@/stores/projectStore';
import type { Session } from '@/types';

/** The workspaces chats can move to; the one they are all in is marked. */
export function MoveTargets({ chats, onMove }: { chats: Session[]; onMove: (to: string) => void }) {
  const projects = useProjectStore((s) => s.projects);
  const inAll = (id: string) => chats.every((c) => c.project_id === id);
  return (
    <>
      {projects
        .filter((p) => !p.archived || inAll(p.id))
        .map((p) => (
          <DropdownMenuItem key={p.id} disabled={inAll(p.id)} onSelect={() => onMove(p.id)}>
            <span className="truncate">{p.name}</span>
            {inAll(p.id) && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      {chats.some((c) => c.project_id) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onMove('')}>No workspace</DropdownMenuItem>
        </>
      )}
    </>
  );
}
