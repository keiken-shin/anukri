import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GraphIcon, MessageSquare, FileText, Clock, Trash2, Pencil, MoreHorizontal, Settings } from '@/components/icons';
import { useProjectStore } from '@/stores/projectStore';
import { useConfirmStore } from '@/stores/confirmStore';
import type { Project } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const TABS = ['Chat', 'Files', 'Graph', 'Timeline', 'Settings'] as const;
export type Tab = (typeof TABS)[number];

const TAB_ICON = { Chat: MessageSquare, Files: FileText, Graph: GraphIcon, Timeline: Clock, Settings };

/** Title, actions and tabs of a project. Render it inside the page's <Tabs>. */
export function ProjectWorkspaceHeader({ project, filesCount }: { project: Project; filesCount: number }) {
  const navigate = useNavigate();
  const { updateProject, deleteProject } = useProjectStore();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);

  const finishRename = async (save: boolean) => {
    const next = name.trim();
    if (save && next && next !== project.name) await updateProject(project.id, { name: next });
    else setName(project.name);
    setEditing(false);
  };

  const remove = async () => {
    const yes = await useConfirmStore.getState().confirm({
      title: `Delete ${project.name}?`,
      message: 'The project, its files and its settings are deleted. Its chats are kept, outside any project.',
      kind: 'warning',
    });
    if (!yes) return;
    navigate('/projects');
    await deleteProject(project.id);
  };

  return (
    <div className="border-b">
      <div className="mx-auto w-full max-w-3xl px-10 pt-6">
      <Breadcrumb className="mb-3">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link to="/projects">Projects</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{project.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex items-center gap-2">
        {editing ? (
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finishRename(true);
              if (e.key === 'Escape') finishRename(false);
            }}
            onBlur={() => finishRename(true)}
            autoFocus
            aria-label="Project name"
            className="h-10 max-w-md text-2xl font-semibold md:text-2xl"
          />
        ) : (
          <h1 className="page-title truncate">{project.name}</h1>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Project actions" className="text-muted-foreground">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={remove}>
              <Trash2 />
              Delete project
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {project.description && <p className="mt-1 text-sm text-muted-foreground">{project.description}</p>}

      <TabsList variant="line" className="mt-5 h-auto gap-4 p-0">
        {TABS.map((t) => {
          const Icon = TAB_ICON[t];
          return (
            <TabsTrigger key={t} value={t} className="flex-none px-0 pb-3">
              <Icon />
              {t}
              {t === 'Files' && filesCount > 0 && (
                <Badge variant="secondary" className="h-4 min-w-4 px-1 text-[10px] tabular-nums">
                  {filesCount}
                </Badge>
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
      </div>
    </div>
  );
}
