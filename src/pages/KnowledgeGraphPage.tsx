import { useEffect, useMemo, useCallback, useState } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  type Connection,
  type Node as FlowNode,
  type Edge as FlowEdge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { GraphIcon, Plus, Trash2, Download, ArrangeIcon, FileCode } from '@/components/icons';
import { PageHeader } from '@/components/common/PageHeader';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { FitView } from '@/components/graph/FitView';
import { KnowledgeGraphNode } from '@/components/graph/KnowledgeGraphNode';
import { useGraphStore } from '@/stores/graphStore';
import { useProjectStore } from '@/stores/projectStore';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { NODE_CATEGORY_COLORS, NODE_CATEGORIES } from '@/types';
import type { NodeCategory } from '@/types';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { applyForceLayout } from '@/utils/layout';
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

type GraphView = 'memory' | 'code';

/** What the Rust code map returns. Mirrors `core::map::CodeMap`. */
interface CodeSymbol { name: string; kind: string; line: number }
interface CodeFile { path: string; language: string; symbols: CodeSymbol[]; imports: string[] }
interface CodeMap { files: CodeFile[]; unparsed: number; build_ms: number }

/**
 * Lay the code map out as a graph: one node per file, one arrow per import.
 *
 * Packed into a block of columns rather than one column per folder. One
 * column per folder was the first try: with forty folders it drew a band
 * twelve thousand pixels wide, most of it empty, and at the zoom that fitted
 * it on screen nothing could be read. The files arrive sorted by path, so
 * flowing them down each column keeps folder-mates side by side anyway.
 */
function buildCodeFlow(map: CodeMap | null): { nodes: FlowNode[]; edges: FlowEdge[] } {
  if (!map || map.files.length === 0) return { nodes: [], edges: [] };

  const COLUMN = 260;
  const ROW = 76;
  // Keep the block roughly as wide as it is tall, so it fills the canvas
  // instead of becoming a strip in either direction.
  const perColumn = Math.max(6, Math.ceil(Math.sqrt(map.files.length * 1.6)));

  const nodes: FlowNode[] = map.files.map((f, i) => ({
    id: f.path,
    type: 'knowledgeNode',
    position: {
      x: Math.floor(i / perColumn) * COLUMN,
      y: (i % perColumn) * ROW,
    },
    data: {
      // Just the file name. The whole path is long and the same prefix
      // repeats on every node, which is noise at this size.
      label: f.path.slice(f.path.lastIndexOf('/') + 1),
      category: 'TOOL' as NodeCategory,
      color: f.language === 'rust' ? '#D97757' : '#4A9EBB',
      // How much the file defines, as a number. The ideas graph puts its
      // category here, which for a file would be the same word every time.
      badge: String(f.symbols.length),
      // More definitions means a stronger node, so the files that carry the
      // project stand out before anyone reads a number.
      relevance: Math.min(1, 0.35 + f.symbols.length / 40),
    },
  }));

  const known = new Set(map.files.map((f) => f.path));
  const edges: FlowEdge[] = [];
  for (const f of map.files) {
    for (const target of f.imports) {
      if (!known.has(target)) continue;
      edges.push({
        id: `${f.path}->${target}`,
        source: f.path,
        target,
        label: '',
        animated: false,
        // Quiet, but really there. The first try used the border colour at
        // half opacity and the arrows were invisible on screen, which made
        // the legend's promise of them a lie.
        style: { stroke: 'var(--muted-foreground)', strokeWidth: 1, opacity: 0.35 },
      });
    }
  }

  return { nodes, edges };
}

const nodeTypes = {
  knowledgeNode: KnowledgeGraphNode,
};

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
                  {cat}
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

export function KnowledgeGraphPage() {
  const { nodes: storeNodes, edges: storeEdges, fetchGraph, addNode, addEdge: storeAddEdge, updateNodePositions, deleteNode } = useGraphStore();
  const [flowNodes, setFlowNodes, onFlowNodesChange] = useNodesState<FlowNode>([]);
  const [flowEdges, setFlowEdges, onFlowEdgesChange] = useEdgesState<FlowEdge>([]);
  const [arranged, setArranged] = useState(0);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Two things can be drawn here. The ideas graph is built from what was said
  // in chats; the code map is read from the project's own files. They answer
  // different questions, so they are a switch rather than one merged picture.
  const [view, setView] = useState<GraphView>('memory');
  const { projects, fetchProjects } = useProjectStore();
  const codeProjects = useMemo(
    () => projects.filter((p) => (p.workspace_root || '').trim().length > 0),
    [projects],
  );
  const [projectId, setProjectId] = useState<string>('');
  const [codeMap, setCodeMap] = useState<CodeMap | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);

  useEffect(() => { fetchGraph(); fetchProjects(); }, [fetchGraph, fetchProjects]);

  // Pick the first project with a folder, so the view has something to show
  // without the person choosing first.
  useEffect(() => {
    if (!projectId && codeProjects.length > 0) setProjectId(codeProjects[0].id);
  }, [codeProjects, projectId]);

  useEffect(() => {
    if (view !== 'code' || !projectId) return;
    let cancelled = false;
    setCodeLoading(true);
    setCodeError(null);
    invoke<CodeMap>('get_code_map', { projectId })
      .then((m) => { if (!cancelled) setCodeMap(m); })
      .catch((e) => { if (!cancelled) setCodeError(String(e)); })
      .finally(() => { if (!cancelled) setCodeLoading(false); });
    return () => { cancelled = true; };
  }, [view, projectId]);

  useEffect(() => {
    if (view !== 'code') return;
    const built = buildCodeFlow(codeMap);
    setFlowNodes(built.nodes);
    setFlowEdges(built.edges);
    setSelectedNodeId(null);
  }, [view, codeMap, setFlowNodes, setFlowEdges]);

  // Click a file and only its own imports stay lit.
  //
  // Four hundred arrows drawn at once is a hairball: true, and no use to
  // anyone. Dimming the rest turns the same picture into an answer to "what
  // does this one file depend on".
  useEffect(() => {
    if (view !== 'code') return;
    setFlowEdges((edges) =>
      edges.map((e) => {
        const touches = !selectedNodeId || e.source === selectedNodeId || e.target === selectedNodeId;
        return {
          ...e,
          animated: Boolean(selectedNodeId) && touches,
          style: {
            stroke: touches && selectedNodeId ? 'var(--primary)' : 'var(--muted-foreground)',
            strokeWidth: touches && selectedNodeId ? 1.75 : 1,
            opacity: touches ? 0.35 + (selectedNodeId ? 0.55 : 0) : 0.06,
          },
        };
      }),
    );
  }, [view, selectedNodeId, setFlowEdges]);

  useEffect(() => {
    if (view !== 'memory') return;
    const fNodes: FlowNode[] = storeNodes.map((n) => {
      let relevance = 0.5;
      try {
        const meta = JSON.parse(n.metadata || '{}');
        if (typeof meta.relevance === 'number') relevance = meta.relevance;
      } catch {}
      return {
        id: n.id,
        type: 'knowledgeNode',
        position: { x: n.x, y: n.y },
        data: {
          label: n.label,
          category: n.category as NodeCategory,
          color: n.color,
          relevance,
        },
      };
    });
    setFlowNodes(fNodes);
  }, [view, storeNodes]);

  // Sync store edges to flow edges
  useEffect(() => {
    if (view !== 'memory') return;
    const fEdges: FlowEdge[] = storeEdges.map((e) => ({
      id: e.id,
      source: e.source_id,
      target: e.target_id,
      label: e.label || '',
      animated: false,
      style: { stroke: 'var(--color-zinc-300)', strokeWidth: 1.5 },
      labelStyle: { fontSize: 10, fill: 'var(--muted-foreground)' },
    }));
    setFlowEdges(fEdges);
  }, [view, storeEdges]);

  // Save positions on drag stop
  const handleNodesChange = useCallback((changes: Parameters<typeof onFlowNodesChange>[0]) => {
    onFlowNodesChange(changes);
    // The code map is read from the files, so a dragged file node is not
    // saved: next build would overwrite it anyway, and a position that
    // silently reverts is worse than one that never claimed to stick.
    if (view === 'code') return;
    // React Flow 13 hands over a changeset object; toArray() gives the list.
    const posChanges = changes
      .toArray()
      .filter((c) => c.type === 'position' && (c as { dragging?: boolean }).dragging === false && (c as { position?: { x: number; y: number } }).position)
      .map((c) => {
        const pc = c as { id: string; position: { x: number; y: number } };
        return { id: pc.id, x: pc.position.x, y: pc.position.y };
      });
    if (posChanges.length > 0) {
      updateNodePositions(posChanges);
    }
  }, [onFlowNodesChange, updateNodePositions]);

  const handleConnect = useCallback((connection: Connection) => {
    if (connection.source && connection.target) {
      storeAddEdge(connection.source, connection.target);
    }
  }, [storeAddEdge]);

  const handleAddNode = async (label: string, category: NodeCategory) => {
    // Position new nodes in a grid-like layout
    const angle = (storeNodes.length * 60) % 360;
    const r = 200 + Math.floor(storeNodes.length / 6) * 120;
    const x = 400 + r * Math.cos(angle * Math.PI / 180);
    const y = 300 + r * Math.sin(angle * Math.PI / 180);
    await addNode(label, category, x, y);
  };

  const handleDeleteSelected = async () => {
    if (selectedNodeId) {
      await deleteNode(selectedNodeId);
      setSelectedNodeId(null);
    }
  };

  const handleExport = async () => {
    try {
      const json = await invoke<string>('export_graph_json');
      const path = await save({ defaultPath: 'anukri-graph.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (path) await writeTextFile(path, json);
    } catch (e) {
      console.error('Export failed:', e);
    }
  };

  const handleAutoLayout = async () => {
    if (flowNodes.length === 0) return;
    const positionedNodes = applyForceLayout(flowNodes, flowEdges, {
      nodeRadius: 105,
      linkDistance: 160,
      strength: -600,
    });
    
    setFlowNodes(positionedNodes);
    setArranged((n) => n + 1);

    const positions = positionedNodes.map(n => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y
    }));
    await updateNodePositions(positions);
  };

  // Legend counts
  const categoryCounts = storeNodes.reduce<Record<string, number>>((acc, n) => {
    acc[n.category] = (acc[n.category] || 0) + 1;
    return acc;
  }, {});

  const isCode = view === 'code';
  const codeSymbolCount = codeMap?.files.reduce((n, f) => n + f.symbols.length, 0) ?? 0;
  const description = isCode
    ? codeLoading
      ? 'Reading the project files...'
      : `${codeMap?.files.length ?? 0} ${codeMap?.files.length === 1 ? 'file' : 'files'} · ${codeSymbolCount} ${codeSymbolCount === 1 ? 'definition' : 'definitions'} · ${flowEdges.length} ${flowEdges.length === 1 ? 'import' : 'imports'}`
    : `${storeNodes.length} ${storeNodes.length === 1 ? 'idea' : 'ideas'} · ${storeEdges.length} ${storeEdges.length === 1 ? 'connection' : 'connections'}`;

  return (
    <div className="flex flex-col h-full">
      {/* Header area */}
      <div className="border-b border-border px-12 pt-12 pb-6">
        <PageHeader
          // The two indexes the harness keeps (T5.3): what the code holds, and
          // what the chats have said. Named for what each one is, so the page
          // does not have to be explained.
          label={isCode ? 'What the project contains' : 'What your chats have said'}
          title={isCode ? 'Code map' : 'Memory index'}
          description={description}
          actions={
            <>
              <ToggleGroup
                type="single"
                value={view}
                onValueChange={(v) => v && setView(v as GraphView)}
                variant="outline"
                size="sm"
              >
                <ToggleGroupItem value="memory" aria-label="Show the memory index">
                  Memory
                </ToggleGroupItem>
                <ToggleGroupItem value="code" aria-label="Show the code map">
                  Code
                </ToggleGroupItem>
              </ToggleGroup>

              {isCode && codeProjects.length > 1 && (
                <Select value={projectId} onValueChange={setProjectId}>
                  <SelectTrigger size="sm" className="w-48">
                    <SelectValue placeholder="Pick a project" />
                  </SelectTrigger>
                  <SelectContent>
                    {codeProjects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              {!isCode && selectedNodeId && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDeleteSelected}
                  className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 />
                  Delete idea
                </Button>
              )}
              {!isCode && (
                <>
                  <Button variant="outline" size="sm" onClick={handleAutoLayout} disabled={storeNodes.length === 0}>
                    <ArrangeIcon />
                    Arrange
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleExport} disabled={storeNodes.length === 0}>
                    <Download />
                    Export
                  </Button>
                  <Button size="sm" onClick={() => setAddModalOpen(true)}>
                    <Plus />
                    Add idea
                  </Button>
                </>
              )}
            </>
          }
        />

        {/* Category legend */}
        {!isCode && storeNodes.length > 0 && (
          <div className="-mt-2 flex flex-wrap gap-4">
            {NODE_CATEGORIES.filter((c) => categoryCounts[c] > 0).map((cat) => (
              <div key={cat} className="flex items-center gap-1.5">
                <div
                  className="size-2 rounded-full"
                  style={{ backgroundColor: NODE_CATEGORY_COLORS[cat] }}
                />
                <span className="text-xs text-foreground/80">{cat}</span>
                <span className="text-xs text-muted-foreground tabular-nums">({categoryCounts[cat]})</span>
              </div>
            ))}
          </div>
        )}

        {/* What a file node is coloured by */}
        {isCode && (codeMap?.files.length ?? 0) > 0 && (
          <div className="-mt-2 flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5">
              <div className="size-2 rounded-full" style={{ backgroundColor: '#D97757' }} />
              <span className="text-xs text-foreground/80">Rust</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="size-2 rounded-full" style={{ backgroundColor: '#4A9EBB' }} />
              <span className="text-xs text-foreground/80">TypeScript</span>
            </div>
            <span className="text-xs text-muted-foreground">
              The number is how much a file defines. An arrow means one file imports
              another. Click a file to see only its own.
            </span>
          </div>
        )}
      </div>

      {/* Graph canvas */}
      <div className="flex-1 relative">
        {isCode && codeError ? (
          <Empty className="absolute inset-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileCode />
              </EmptyMedia>
              <EmptyTitle>The code map could not be read</EmptyTitle>
              <EmptyDescription>{codeError}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : isCode && flowNodes.length === 0 ? (
          <Empty className="absolute inset-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileCode />
              </EmptyMedia>
              <EmptyTitle>
                {codeLoading ? 'Reading the project files...' : 'Nothing to map here'}
              </EmptyTitle>
              <EmptyDescription>
                {codeLoading
                  ? 'This takes a moment the first time.'
                  : codeProjects.length === 0
                    ? 'No project has a folder on disk yet. Pick one in Project Settings, then come back.'
                    : 'This project has no Rust or TypeScript files that define anything.'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : !isCode && storeNodes.length === 0 ? (
          <Empty className="absolute inset-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <GraphIcon />
              </EmptyMedia>
              <EmptyTitle>Nothing in the memory index yet</EmptyTitle>
              <EmptyDescription>Build it from a chat with the graph panel beside it, or add an idea yourself.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={() => setAddModalOpen(true)}>
                <Plus />
                Add an idea
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            onNodesChange={handleNodesChange}
            onEdgesChange={onFlowEdgesChange}
            onConnect={handleConnect}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            nodeTypes={nodeTypes}
            deleteKeyCode={null}
            minZoom={0.05}
            maxZoom={2}
          >
            <Background variant={BackgroundVariant.Dots} color="var(--color-zinc-300)" size={1} gap={16} />
            <FitView of={`${view}-${projectId}-${arranged}`} />
            <Controls />
            <MiniMap
              nodeColor={(node) => {
                const cat = node.data?.category as NodeCategory;
                return NODE_CATEGORY_COLORS[cat] || '#5A67D8';
              }}
              style={{ borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card)' }}
            />
          </ReactFlow>
        )}
      </div>

      {addModalOpen && (
        <AddNodeModal
          onAdd={handleAddNode}
          onClose={() => setAddModalOpen(false)}
        />
      )}
    </div>
  );
}
