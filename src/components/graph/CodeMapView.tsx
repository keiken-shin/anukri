import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge as FlowEdge,
  type Node as FlowNode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Spinner } from '@/components/ui/spinner';
import type { NodeCategory } from '@/types';
import { FitView } from './FitView';
import { KnowledgeGraphNode } from './KnowledgeGraphNode';

const nodeTypes = { knowledgeNode: KnowledgeGraphNode };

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
      // code stand out before anyone reads a number.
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
        type: 'straight',
        sourceHandle: 'middle',
        targetHandle: 'middle',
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

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The files of a workspace's folder, and which imports which. Read from disk, so nothing here can be edited. */
export function CodeMapView({ workspaceId }: { workspaceId: string }) {
  const [map, setMap] = useState<CodeMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);

  useEffect(() => {
    let live = true;
    setMap(null);
    setError(null);
    setSelected(null);
    invoke<CodeMap>('get_code_map', { projectId: workspaceId })
      .then((m) => live && setMap(m))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [workspaceId]);

  const flow = useMemo(() => buildCodeFlow(map), [map]);
  useEffect(() => setNodes(flow.nodes), [flow, setNodes]);

  // Click a file and only its own imports stay lit. Four hundred arrows at
  // once is true, and no use to anyone.
  useEffect(() => {
    setEdges(
      flow.edges.map((e) => {
        const touches = !selected || e.source === selected || e.target === selected;
        return {
          ...e,
          animated: !!selected && touches,
          style: {
            stroke: selected && touches ? 'var(--primary)' : 'var(--muted-foreground)',
            strokeWidth: selected && touches ? 1.75 : 1,
            opacity: !touches ? 0.06 : selected ? 0.9 : 0.35,
          },
        };
      }),
    );
  }, [flow, selected, setEdges]);

  if (error || !map || flow.nodes.length === 0) {
    return (
      <p className="flex h-full items-center justify-center gap-2 px-8 text-center text-sm text-muted-foreground" role="status">
        {error ??
          (map ? (
            'This folder has no Rust or TypeScript files that define anything.'
          ) : (
            <>
              <Spinner /> Reading the files. This takes a moment the first time.
            </>
          ))}
      </p>
    );
  }

  const definitions = map.files.reduce((n, f) => n + f.symbols.length, 0);
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_, n) => setSelected(n.id)}
          onPaneClick={() => setSelected(null)}
          nodeTypes={nodeTypes}
          nodesConnectable={false}
          deleteKeyCode={null}
          minZoom={0.05}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} color="var(--border)" size={1} gap={18} />
          <FitView of={workspaceId} />
        </ReactFlow>
      </div>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        {plural(map.files.length, 'file')}, {plural(definitions, 'definition')}, {plural(flow.edges.length, 'import')}. The
        number is how much a file defines. An arrow is an import. Click a file to see only its own.
      </p>
    </div>
  );
}
