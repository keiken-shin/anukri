import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge as FlowEdge,
  type Node as FlowNode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrangeIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useGraphStore } from '@/stores/graphStore';
import type { GraphEdge, GraphNode, NodeCategory } from '@/types';
import { applyForceLayout, isPlaced } from '@/utils/layout';
import { FitView } from './FitView';
import { KnowledgeGraphNode } from './KnowledgeGraphNode';

const nodeTypes = { knowledgeNode: KnowledgeGraphNode };
const LAYOUT = { nodeRadius: 105, linkDistance: 160, strength: -600 };

function relevanceOf(n: GraphNode): number {
  try {
    const r = JSON.parse(n.metadata || '{}').relevance;
    return typeof r === 'number' ? r : 0.5;
  } catch {
    return 0.5;
  }
}

/**
 * The ideas graph, wherever it is shown: its own page, a workspace, and beside
 * a chat. Ideas the app added have no place yet; they get one here, and the
 * ones already placed stay where they are.
 */
export function IdeaGraph({
  nodes,
  edges,
  view,
  empty,
  editable = false,
  onSelect,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Changes when another graph is shown, to bring it all on screen. */
  view: string;
  /** What to say when there is nothing to draw. */
  empty: string;
  /** Move ideas and link them. */
  editable?: boolean;
  onSelect?: (id: string | null) => void;
}) {
  const { updateNodePositions, addEdge } = useGraphStore();
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [flowEdges, setFlowEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);
  const [arranged, setArranged] = useState(0);

  const drawnEdges = useMemo(() => {
    const shown = new Set(nodes.map((n) => n.id));
    return edges
      .filter((e) => shown.has(e.source_id) && shown.has(e.target_id))
      .map((e): FlowEdge => ({
        id: e.id,
        source: e.source_id,
        target: e.target_id,
        type: 'straight',
        sourceHandle: 'middle',
        targetHandle: 'middle',
        label: e.label?.replace(/_/g, ' '),
        style: { stroke: 'var(--muted-foreground)', strokeWidth: 1.2, opacity: 0.45 },
        labelStyle: { fontSize: 10, fill: 'var(--muted-foreground)' },
        labelBgStyle: { fill: 'var(--card)' },
      }));
  }, [nodes, edges]);

  const place = useCallback(
    async (all: FlowNode[], keepPlaced: boolean) => {
      const placed = applyForceLayout(all, drawnEdges, { ...LAYOUT, keepPlaced });
      setFlowNodes(placed);
      setArranged((n) => n + 1);
      await updateNodePositions(placed.map((n) => ({ id: n.id, ...n.position })));
    },
    [drawnEdges, setFlowNodes, updateNodePositions],
  );

  useEffect(() => {
    const all = nodes.map((n): FlowNode => ({
      id: n.id,
      type: 'knowledgeNode',
      position: { x: n.x, y: n.y },
      data: { label: n.label, category: n.category as NodeCategory, color: n.color, relevance: relevanceOf(n) },
    }));
    setFlowEdges(drawnEdges);
    if (all.some((n) => !isPlaced(n.position))) void place(all, true);
    else setFlowNodes(all);
  }, [nodes, drawnEdges, place, setFlowEdges, setFlowNodes]);

  const changed = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      onNodesChange(changes);
      const moved = changes
        .toArray()
        .flatMap((c) => (c.type === 'position' && c.dragging === false && c.position ? [{ id: c.id, x: c.position.x, y: c.position.y }] : []));
      if (moved.length > 0) void updateNodePositions(moved);
    },
    [onNodesChange, updateNodePositions],
  );

  if (nodes.length === 0) {
    return <p className="flex h-full items-center justify-center px-8 text-center text-sm text-balance text-muted-foreground">{empty}</p>;
  }

  return (
    <ReactFlow
      nodes={flowNodes}
      edges={flowEdges}
      nodeTypes={nodeTypes}
      onNodesChange={changed}
      onEdgesChange={onEdgesChange}
      onConnect={(c: Connection) => c.source && c.target && void addEdge(c.source, c.target)}
      onNodeClick={(_, n) => onSelect?.(n.id)}
      onPaneClick={() => onSelect?.(null)}
      nodesDraggable={editable}
      nodesConnectable={editable}
      elementsSelectable={editable}
      deleteKeyCode={null}
      minZoom={0.05}
      maxZoom={2}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} color="var(--border)" size={1} gap={18} />
      <FitView of={`${view}-${arranged}`} />
      <Panel position="top-right">
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => void place(flowNodes, false)}
          className="bg-card text-muted-foreground"
          aria-label="Arrange the ideas"
          title="Arrange the ideas"
        >
          <ArrangeIcon />
        </Button>
      </Panel>
    </ReactFlow>
  );
}
