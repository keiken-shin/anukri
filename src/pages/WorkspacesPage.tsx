import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Pin, Plus, Search, WorkspaceIcon } from '@/components/icons';
import { Nothing, Page, PageHeader } from '@/components/common/Page';
import { RenameInput } from '@/components/common/ItemMenu';
import { List, ListRow } from '@/components/common/ListRow';
import { MemoryScope } from '@/components/workspace/MemoryScope';
import { WorkspaceMenu } from '@/components/workspace/WorkspaceMenu';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { formatRelativeTime } from '@/utils';
import type { Project } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { hold } from '@/utils/softly';

function NewWorkspace({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isolated, setIsolated] = useState(false);

  const create = async () => {
    if (!name.trim()) return;
    const w = await useProjectStore.getState().createProject(name.trim(), description.trim() || undefined, isolated);
    onClose();
    navigate(`/workspaces/${w.id}`);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
          <DialogDescription>Give a piece of your work a place of its own.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="workspace-name">Name</Label>
            <Input id="workspace-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Website redesign" autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="workspace-about">
              What is it about? <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input id="workspace-about" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-medium">Should it share what it learns?</span>
            <MemoryScope isolated={isolated} onChange={setIsolated} />
            <p className="text-xs text-muted-foreground">You can change your mind later, in the workspace's settings.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WorkspacesPage() {
  const navigate = useNavigate();
  const { projects, fetchProjects, updateProject } = useProjectStore();
  const sessions = useSessionStore((s) => s.sessions);
  const [filter, setFilter] = useState('');
  const { state } = useLocation();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    void hold(fetchProjects());
  }, [fetchProjects]);

  // "New workspace" in the right-click menu of the side bar, also from this page.
  useEffect(() => {
    if (!state?.create) return;
    setAdding(true);
    navigate('.', { replace: true });
  }, [state, navigate]);

  const q = filter.trim().toLowerCase();
  const active = projects.filter((p) => !p.archived);
  const shown = active
    .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q))
    .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned));

  const detail = (p: Project) => {
    const n = sessions.filter((s) => s.project_id === p.id && !s.archived).length;
    return [p.description, n === 1 ? '1 chat' : `${n} chats`, p.isolated && 'Isolated'].filter(Boolean).join(' · ');
  };

  return (
    <Page>
      <PageHeader
        title="Workspaces"
        description="A place for each thing you work on, with its chats, files and notes together."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus /> New workspace
          </Button>
        }
      />

      {/* A filter for a list that fits on the screen is one more thing to look past. */}
      {active.length > 7 && (
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a workspace" aria-label="Find a workspace" className="pl-9" />
        </div>
      )}

      {shown.length === 0 ? (
        <Nothing>{q ? 'No workspace matches.' : 'No workspaces yet. Make one for something you are working on, or just start a chat.'}</Nothing>
      ) : (
        <List>
          {shown.map((p) => (
            <ListRow
              key={p.id}
              icon={p.is_pinned ? Pin : WorkspaceIcon}
              title={p.name}
              detail={detail(p)}
              end={`${formatRelativeTime(p.last_opened_at || p.updated_at)} ago`}
              onOpen={() => navigate(`/workspaces/${p.id}`)}
              editing={
                renaming === p.id && (
                  <RenameInput
                    initial={p.name}
                    onDone={(name) => {
                      setRenaming(null);
                      if (name) void updateProject(p.id, { name });
                    }}
                  />
                )
              }
              menu={(dots) => <WorkspaceMenu workspace={p} trigger={dots} onRename={() => setRenaming(p.id)} />}
            />
          ))}
        </List>
      )}

      {adding && <NewWorkspace onClose={() => setAdding(false)} />}
    </Page>
  );
}
