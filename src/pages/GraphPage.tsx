import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { toast } from 'sonner';
import { Download, MoreHorizontal, Plus, Sparkles, Trash2 } from '@/components/icons';
import { COLUMN, PageHeader } from '@/components/common/Page';
import { CodeMapView } from '@/components/graph/CodeMapView';
import { IdeaGraph } from '@/components/graph/IdeaGraph';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { readChat } from '@/services/learn';
import { useGraphStore } from '@/stores/graphStore';
import { useProjectStore } from '@/stores/projectStore';
import { useRunStore } from '@/stores/runStore';
import { NODE_CATEGORIES, NODE_CATEGORY_COLORS, categoryName } from '@/types';
import type { NodeCategory } from '@/types';
import { cn } from '@/utils';
import { hold } from '@/utils/softly';

const ALL = 'all';

function AddNodeModal({ onAdd, onClose }: { onAdd: (label: string, cat: NodeCategory) => void; onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState<NodeCategory>('TOPIC');
  const submit = () => {
    if (label.trim()) {
      onAdd(label.trim(), category);
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add an idea</DialogTitle>
          <DialogDescription>A concept, decision or part to keep in the graph.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="node-label">Label</Label>
            <Input
              id="node-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              autoFocus
              placeholder="e.g. Pattern Language"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Category</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={1}
              value={category}
              onValueChange={(v) => v && setCategory(v as NodeCategory)}
              aria-label="Category"
              className="flex-wrap"
            >
              {NODE_CATEGORIES.map((cat) => (
                <ToggleGroupItem key={cat} value={cat} className="gap-1.5 px-2 text-xs">
                  <span className="size-1.5 rounded-full" style={{ backgroundColor: NODE_CATEGORY_COLORS[cat] }} />
                  {categoryName(cat)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!label.trim()}>
            Add idea
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Chats from before the graph filled itself. One button reads them all. */
function OlderChats() {
  const [ids, setIds] = useState<string[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const [stopped, setStopped] = useState<{ yes: boolean }>({ yes: false });
  const learned = useRunStore((s) => s.learned);

  useEffect(() => {
    if (at === null) hold(invoke<string[]>('unread_chats')).then(setIds, () => setIds([]));
  }, [at, learned]);

  const read = async () => {
    const stop = { yes: false };
    setStopped(stop);
    let ideas = 0;
    try {
      for (let i = 0; i < ids.length && !stop.yes; i++) {
        setAt(i);
        ideas += (await readChat(ids[i], false))[0];
        await useGraphStore.getState().refresh();
      }
      toast.success(ideas === 1 ? '1 new idea in the graph' : `${ideas} new ideas in the graph`);
    } catch (e) {
      toast.error('Could not read the older chats', { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setAt(null);
    }
  };

  if (ids.length === 0) return null;
  return (
    <div className="flex min-h-8 items-center gap-3 text-sm text-muted-foreground" role="status">
      {at === null ? (
        <>
          {ids.length === 1 ? '1 chat is not in the graph yet.' : `${ids.length} chats are not in the graph yet.`}
          <Button variant="outline" size="sm" onClick={read} className="text-foreground">
            <Sparkles />
            {ids.length === 1 ? 'Read it' : 'Read them'}
          </Button>
        </>
      ) : (
        <>
          <Spinner />
          Reading chat {at + 1} of {ids.length}
          <Button variant="ghost" size="sm" disabled={stopped.yes} onClick={() => setStopped((s) => ((s.yes = true), { yes: true }))}>
            {stopped.yes ? 'Stopping' : 'Stop'}
          </Button>
        </>
      )}
    </div>
  );
}

/** The graph (T8.3): the ideas from the chats, or the code of a workspace's folder. */
export function GraphPage() {
  const { nodes, edges, fetchGraph, addNode, deleteNode } = useGraphStore();
  const projects = useProjectStore((s) => s.projects);
  // Whose graph, in the address, so a workspace can link to its own.
  const [params, setParams] = useSearchParams();
  const of = params.get('of') ?? ALL;
  const [view, setView] = useState<'ideas' | 'code'>('ideas');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    setSelected(null);
    void hold(fetchGraph(of === ALL ? undefined : of));
  }, [of, fetchGraph]);

  const isCode = view === 'code';
  const withFolder = projects.filter((p) => p.workspace_root?.trim());
  const choices = isCode ? withFolder : projects;
  const codeOf = withFolder.find((p) => p.id === of)?.id ?? withFolder[0]?.id;

  const counts = useMemo(() => {
    const n: Partial<Record<NodeCategory, number>> = {};
    for (const x of nodes) n[x.category as NodeCategory] = (n[x.category as NodeCategory] ?? 0) + 1;
    return n;
  }, [nodes]);

  const exportJson = async () => {
    try {
      const json = await invoke<string>('export_graph_json');
      const path = await save({ defaultPath: 'anukri-graph.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (path) await writeTextFile(path, json);
    } catch (e) {
      toast.error('Could not save the graph', { description: String(e) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className={cn(COLUMN, 'pt-10 pb-5')}>
        <PageHeader
          className="mb-5"
          title="Graph"
          description={
            isCode
              ? "The code in a workspace's folder: which file uses which."
              : 'The names, decisions and next steps from your chats, and how they connect. It grows as you talk, and new chats can draw on it.'
          }
          actions={
            <>
              {!isCode && (
                <Button variant="outline" onClick={() => setAdding(true)}>
                  <Plus />
                  Add an idea
                </Button>
              )}
              {!isCode && nodes.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="More for the graph" className="-mr-2 text-muted-foreground">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={exportJson}>
                      <Download />
                      Save the shared graph as a file
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && setView(v as typeof view)}>
            <ToggleGroupItem value="ideas" className="px-3">Ideas</ToggleGroupItem>
            <ToggleGroupItem value="code" className="px-3">Code</ToggleGroupItem>
          </ToggleGroup>
          {choices.length > 0 && (
            <Select value={isCode ? codeOf : of} onValueChange={(v) => setParams(v === ALL ? {} : { of: v }, { replace: true })}>
              <SelectTrigger size="sm" className="w-52" aria-label="Whose graph">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {!isCode && <SelectItem value={ALL}>All that is shared</SelectItem>}
                {choices.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="ml-auto">{!isCode && <OlderChats />}</div>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 border-t">
        {isCode ? (
          codeOf ? (
            <CodeMapView workspaceId={codeOf} />
          ) : (
            <p className="flex h-full items-center justify-center px-8 text-center text-sm text-muted-foreground">
              No workspace has a folder yet. Link one under Sources in a workspace.
            </p>
          )
        ) : (
          <IdeaGraph
            nodes={nodes}
            edges={edges}
            view={of}
            editable
            onSelect={setSelected}
            empty="Nothing here yet. It grows as you talk."
          />
        )}
        {!isCode && selected && (
          <Button
            variant="outline"
            size="sm"
            className="absolute top-4 left-4 bg-card text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              void deleteNode(selected);
              setSelected(null);
            }}
          >
            <Trash2 />
            Delete "{nodes.find((n) => n.id === selected)?.label}"
          </Button>
        )}
        {!isCode && nodes.length > 0 && (
          <div className="pointer-events-none absolute bottom-3 left-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {NODE_CATEGORIES.filter((c) => counts[c]).map((c) => (
              <span key={c} className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: NODE_CATEGORY_COLORS[c] }} />
                {categoryName(c)} <span className="tabular-nums opacity-70">{counts[c]}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {adding && (
        <AddNodeModal
          onAdd={(label, category) => void addNode(label, category, 0, 0, of === ALL ? undefined : of)}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}
