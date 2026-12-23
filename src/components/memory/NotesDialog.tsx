import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useProjectStore } from '@/stores/projectStore';
import { useUiStore } from '@/stores/uiStore';
import { MemoryBlocks } from './MemoryBlocks';

/** The notes this chat uses, for a quick look without leaving it (T8.10). */
export function NotesDialog() {
  const navigate = useNavigate();
  const open = useUiStore((s) => s.notes);
  const close = useUiStore((s) => s.closeNotes);
  const workspace = useProjectStore((s) => s.projects.find((p) => p.id === open?.projectId));

  return (
    <Dialog open={open !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle>Notes</DialogTitle>
          <DialogDescription>
            {workspace ? `What Anukri keeps in mind in ${workspace.name}.` : 'What Anukri keeps in mind here.'} Change anything you like.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto px-6 py-5">
          <MemoryBlocks projectId={workspace?.id ?? null} isolated={!!workspace?.isolated} />
        </div>
        <div className="flex justify-between border-t px-6 py-3">
          <Button
            variant="ghost"
            className="-ml-3 text-muted-foreground"
            onClick={() => {
              close();
              navigate(workspace ? `/workspaces/${workspace.id}?tab=knowledge` : '/memory');
            }}
          >
            {workspace ? 'Open in the workspace' : 'Open the Notes page'}
          </Button>
          <Button onClick={close}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
