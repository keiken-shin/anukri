import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConfirmStore } from '@/stores/confirmStore';
import { Plus, WorkspaceIcon, Pin, Trash2, ChevronRight, Search, Pencil } from '@/components/icons';
import { PageHeader } from '@/components/common/PageHeader';
import { useProjectStore } from '@/stores/projectStore';
import { formatRelativeTime, cn } from '@/utils';
import type { Project } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function ProjectsPage() {
  const navigate = useNavigate();
  const { projects, fetchProjects, createProject, updateProject, deleteProject } = useProjectStore();
  const [filter, setFilter] = useState('');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');

  useEffect(() => { fetchProjects(); }, [fetchProjects]);

  const handleOpenNewModal = () => {
    setNewName('');
    setNewDescription('');
    setIsNewModalOpen(true);
  };

  const handleCreateProject = async () => {
    if (!newName.trim()) return;
    const project = await createProject(newName.trim(), newDescription.trim() || undefined);
    setIsNewModalOpen(false);
    navigate(`/projects/${project.id}`);
  };

  const handlePin = async (e: React.MouseEvent, p: Project) => {
    e.stopPropagation();
    await updateProject(p.id, { is_pinned: !p.is_pinned });
  };

  const handleRename = (e: React.MouseEvent, p: Project) => {
    e.stopPropagation();
    setEditName(p.name);
    setEditingProjectId(p.id);
  };

  const handleSaveRename = async (id: string) => {
    if (editName.trim() && editName.trim() !== projects.find((p) => p.id === id)?.name) {
      await updateProject(id, { name: editName.trim() });
    }
    setEditingProjectId(null);
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const yes = await useConfirmStore.getState().confirm({
      title: 'Delete Project',
      message: 'Delete this project? Its chats are kept, outside any project.',
      kind: 'warning',
    });
    if (yes) {
      await deleteProject(id);
    }
  };

  const q = filter.trim().toLowerCase();
  const visible = q
    ? projects.filter((p) => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q))
    : projects;
  const pinned = visible.filter((p) => p.is_pinned);
  const rest = visible.filter((p) => !p.is_pinned);

  const renderRow = (p: Project) => {
    const isEditing = editingProjectId === p.id;
    return (
      <div
        key={p.id}
        onClick={() => !isEditing && navigate(`/projects/${p.id}`)}
        className="group -mx-3 flex cursor-pointer items-center gap-4 rounded-lg px-3 py-3.5 transition-colors hover:bg-accent"
      >
        <div
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-primary-foreground"
          style={{ background: p.color || 'var(--primary)' }}
        >
          <WorkspaceIcon className="size-4" />
        </div>
        <div className="min-w-0 flex-1" onClick={(e) => isEditing && e.stopPropagation()}>
          {isEditing ? (
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveRename(p.id);
                if (e.key === 'Escape') setEditingProjectId(null);
              }}
              onBlur={() => handleSaveRename(p.id)}
              autoFocus
              aria-label="Project name"
              className="h-8 max-w-md font-medium"
            />
          ) : (
            <>
              <div className="truncate text-sm font-medium text-foreground">{p.name}</div>
              {p.description && (
                <p className="truncate text-sm text-muted-foreground">{p.description}</p>
              )}
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={(e) => handlePin(e, p)}
              className={cn('size-7', p.is_pinned ? 'text-primary' : 'text-muted-foreground')}
              title={p.is_pinned ? 'Unpin' : 'Pin'}
              aria-label={p.is_pinned ? 'Unpin' : 'Pin'}
            >
              <Pin className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={(e) => handleRename(e, p)}
              className="size-7 text-muted-foreground"
              title="Rename"
              aria-label="Rename"
            >
              <Pencil className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={(e) => handleDelete(e, p.id)}
              className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              title="Delete"
              aria-label="Delete"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
          <div className="w-16 text-right text-xs text-muted-foreground tabular-nums">
            {formatRelativeTime(p.last_opened_at || p.updated_at)} ago
          </div>
          <ChevronRight className="size-4 text-muted-foreground" />
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-4xl px-12 py-12">
      <PageHeader
        label="Workspace"
        title="Projects"
        description="Group your work into projects. Each project keeps its own chats, documents and graph, shared as context across every chat inside it."
        actions={
          <Button size="sm" onClick={handleOpenNewModal}>
            <Plus /> New project
          </Button>
        }
      />

      {/* Search/filter */}
      <div className="relative mb-6 max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Search projects..."
          aria-label="Search projects"
          className="pl-9"
        />
      </div>

      {visible.length === 0 ? (
        <div className="py-16 text-center text-sm text-muted-foreground">
          {q ? 'No projects match your search.' : 'No projects yet. Create one to begin.'}
        </div>
      ) : (
        <>
          {pinned.length > 0 && (
            <div className="mb-4">
              <div className="section-label mb-1">Pinned</div>
              <div className="divide-y divide-border">{pinned.map(renderRow)}</div>
            </div>
          )}
          <div className="divide-y divide-border">{rest.map(renderRow)}</div>
        </>
      )}

      <Dialog open={isNewModalOpen} onOpenChange={setIsNewModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create New Project</DialogTitle>
            <DialogDescription>A project keeps its chats, documents and graph together.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="new-project-name">Name</Label>
              <Input
                id="new-project-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newName.trim()) handleCreateProject();
                }}
                placeholder="E.g., Website Redesign"
                autoFocus
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-project-desc">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="new-project-desc"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Briefly describe the project goals..."
                rows={3}
                className="resize-none"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsNewModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreateProject} disabled={!newName.trim()}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
