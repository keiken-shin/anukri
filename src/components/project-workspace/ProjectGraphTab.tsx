import { useEffect, useMemo, useCallback, useState } from 'react';
import {
  ReactFlow, Background, BackgroundVariant, Panel } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { FitView } from '@/components/graph/FitView';
import { KnowledgeGraphNode } from '@/components/graph/KnowledgeGraphNode';
import { useGraphStore } from '@/stores/graphStore';
import type { NodeCategory } from '@/types';
import { applyForceLayout } from '@/utils/layout';
import { GraphIcon, ArrangeIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

const nodeTypes = { knowledgeNode: KnowledgeGraphNode };

interface ProjectGraphTabProps {
  projectId: string;
}

export function ProjectGraphTab({ projectId }: ProjectGraphTabProps) {
  const { nodes: storeNodes, edges: storeEdges, fetchGraph, updateNodePositions } = useGraphStore();

  const [arranged, setArranged] = useState(0);

  useEffect(() => {
    fetchGraph(projectId);
  }, [projectId, fetchGraph]);

  // Filter store items to only include this project, just in case the store has global nodes.
  const displayNodes = useMemo(() => storeNodes.filter(n => n.project_id === projectId), [storeNodes, projectId]);
  const displayEdges = useMemo(() => storeEdges.filter(e => e.project_id === projectId), [storeEdges, projectId]);

  const flowNodes = useMemo(() => displayNodes.map((n) => {
    let relevance = 0.5;
    try {
      const meta = JSON.parse(n.metadata || '{}');
      if (typeof meta.relevance === 'number') relevance = meta.relevance;
    } catch {}
    return {
      id: n.id,
      type: 'knowledgeNode',
      position: { x: n.x, y: n.y },
      data: { label: n.label, category: n.category as NodeCategory, color: n.color, relevance },
    };
  }), [displayNodes]);

  const flowEdges = useMemo(() => displayEdges.map((e) => ({
    id: e.id, source: e.source_id, target: e.target_id, label: e.label || undefined,
  })), [displayEdges]);

  const handleAutoLayout = useCallback(async () => {
    if (flowNodes.length === 0) return;
    const positionedNodes = applyForceLayout(flowNodes, flowEdges, {
      nodeRadius: 105,
      linkDistance: 160,
      strength: -600,
    });
    
    const positions = positionedNodes.map(n => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y
    }));
    await updateNodePositions(positions);
    setArranged((n) => n + 1);
  }, [flowNodes, flowEdges, updateNodePositions]);

  return (
    <div className="h-full min-h-96">
      {flowNodes.length === 0 ? (
        <Empty className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GraphIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">No graph yet</EmptyTitle>
            <EmptyDescription className="text-xs">Open a chat in this project and extract its graph from the panel beside it.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ReactFlow nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} minZoom={0.05} proOptions={{ hideAttribution: true }}>
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--border)" />
          <FitView of={`${projectId}-${arranged}`} />
          <Panel position="top-right">
            <Button variant="outline" size="sm" onClick={handleAutoLayout} className="bg-card shadow-xs">
              <ArrangeIcon />
              Arrange
            </Button>
          </Panel>
        </ReactFlow>
      )}
    </div>
  );
}