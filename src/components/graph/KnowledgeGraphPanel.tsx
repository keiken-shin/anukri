import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  useNodesState,
  useEdgesState,
  type Node as FlowNode,
  type Edge as FlowEdge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Network, PanelRightClose, PanelRightOpen, Sparkles, Wand2 } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { cn } from '@/utils';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { KnowledgeGraphNode } from './KnowledgeGraphNode';
import { useGraphStore } from '@/stores/graphStore';
import { useUiStore } from '@/stores/uiStore';
import { useMessageStore } from '@/stores/messageStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { providerRegistry } from '@/providers/registry';
import { extractGraphFromConversation } from '@/services/graphExtraction';
import { invoke } from '@tauri-apps/api/core';
import { NODE_CATEGORY_COLORS } from '@/types';
import type { NodeCategory, GraphNode } from '@/types';
import { applyForceLayout } from '@/utils/layout';

const nodeTypes = {
  knowledgeNode: KnowledgeGraphNode,
};

const EMPTY_MESSAGES: any[] = [];

// ─── Session-scoped display logic ─────────────────────────────────────────────

function getSessionNodes(
  storeNodes: GraphNode[],
  sessionId: string
): GraphNode[] {
  return storeNodes.filter((node) => {
    // Strictly isolate to the session that extracted them
    try {
      const meta = JSON.parse(node.metadata || '{}') as Record<string, unknown>;
      if (meta.source_session_id === sessionId) return true;
      if (Array.isArray(meta.source_session_ids) && meta.source_session_ids.includes(sessionId)) return true;
    } catch {
      // ignore invalid metadata
    }
    return false;
  });
}

// ─── Component ────────────────────────────────────────────────────────────────

export function KnowledgeGraphPanel() {
  const { nodes: storeNodes, edges: storeEdges, fetchGraph, addNode, addEdge, updateNodePositions } = useGraphStore();
  const { graphPanelOpen, toggleGraphPanel } = useUiStore();
  const { messagesBySession } = useMessageStore();
  const { sessions } = useSessionStore();
  const { settings } = useSettingsStore();
  const { providers, activeModelId } = useProviderStore();
  const location = useLocation();

  const [flowNodes, setFlowNodes] = useNodesState<FlowNode>([]);
  const [flowEdges, setFlowEdges] = useEdgesState<FlowEdge>([]);
  const [extracting, setExtracting] = useState(false);
  const [lastIntent, setLastIntent] = useState<string | undefined>();

  const match = location.pathname.match(/\/chat\/([^/]+)/);
  const sessionId = match ? match[1] : undefined;
  const sessionMessages = sessionId ? (messagesBySession[sessionId] || EMPTY_MESSAGES) : EMPTY_MESSAGES;
  const projectId = sessionId ? sessions.find((s) => s.id === sessionId)?.project_id : undefined;

  const [width, setWidth] = useState(300);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = startX - moveEvent.clientX;
      const newWidth = Math.max(220, Math.min(800, startWidth + deltaX));
      setWidth(newWidth);
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'default';
    };

    document.body.style.cursor = 'col-resize';
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  useEffect(() => {
    fetchGraph(projectId);
  }, [fetchGraph, projectId]);

  const handleAutoLayout = async () => {
    if (flowNodes.length === 0) return;
    const positionedNodes = applyForceLayout(flowNodes, flowEdges, {
      width: width,
      height: 600,
      nodeRadius: 80,
      linkDistance: 120,
      strength: -400
    });
    
    setFlowNodes(positionedNodes);

    const positions = positionedNodes.map(n => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y
    }));
    await updateNodePositions(positions);
  };

  // ─── Extract handler ───────────────────────────────────────────────────────

  const handleExtract = useCallback(async () => {
    if (!sessionId || sessionMessages.length === 0) return;

    setExtracting(true);
    try {
      const defaultProvider = providers.find((p) => p.is_default) || providers[0];
      if (!defaultProvider) throw new Error('No provider available');

      const ollamaEndpoint = settings.ollama_host || defaultProvider.endpoint;
      const provider = providerRegistry.createOllama(defaultProvider.id, ollamaEndpoint);

      const modelId = settings.extraction_model || activeModelId;
      if (!modelId) throw new Error('No model active or configured for extraction');

      const chatMessages = sessionMessages.map((m) => ({
        role: m.role as 'user' | 'assistant' | 'system',
        content: m.content,
      }));

      const { nodes: extractedNodes, edges: extractedEdges, conversationType, userIntent } =
        await extractGraphFromConversation(chatMessages, provider, modelId);

      if (extractedNodes.length === 0) {
        toast.info('No ideas found', { description: 'The model found nothing to put in the graph for this chat.' });
        return;
      }

      if (userIntent) setLastIntent(userIntent);

      const labelToId: Record<string, string> = {};
      const scopedNodes = storeNodes.filter((sn) => (sn.project_id || undefined) === projectId);

      for (const n of extractedNodes) {
        const existingNode = scopedNodes.find(
          (sn) => sn.label.toLowerCase() === n.label.toLowerCase()
        );

        if (existingNode) {
          labelToId[n.label.toLowerCase()] = existingNode.id;

          // Tag existing node with this session so it shows in the display
          try {
            const meta = JSON.parse(existingNode.metadata || '{}') as Record<string, unknown>;
            const sessionIds = Array.isArray(meta.source_session_ids)
              ? meta.source_session_ids as string[]
              : (meta.source_session_id ? [meta.source_session_id as string] : []);
            if (!sessionIds.includes(sessionId)) {
              sessionIds.push(sessionId);
              // Persist the updated metadata
              await invoke('update_node_metadata', {
                id: existingNode.id,
                metadata: JSON.stringify({
                  ...meta,
                  source_session_ids: sessionIds,
                  relevance: Math.max((meta.relevance as number) || 0, n.relevance),
                }),
              });
            }
          } catch {
            // Non-fatal — display fallback will still find it
          }
        } else {
          const angle = Math.random() * 2 * Math.PI;
          const distance = 60 + Math.random() * 180;
          const x = 300 + Math.cos(angle) * distance;
          const y = 300 + Math.sin(angle) * distance;

          // Embed session tracking + relevance + conversation context in node metadata
          const metadata = JSON.stringify({
            source_session_id: sessionId,
            source_session_ids: [sessionId],
            relevance: n.relevance,
            conversation_type: conversationType,
          });

          const newNode = await addNode(n.label, n.category, x, y, projectId, metadata);
          labelToId[n.label.toLowerCase()] = newNode.id;
        }
      }

      for (const e of extractedEdges) {
        const sourceId = labelToId[e.source.toLowerCase()];
        const targetId = labelToId[e.target.toLowerCase()];

        if (sourceId && targetId) {
          const edgeExists = storeEdges.some(
            (se) =>
              (se.source_id === sourceId && se.target_id === targetId) ||
              (se.source_id === targetId && se.target_id === sourceId)
          );

          if (!edgeExists) {
            await addEdge(sourceId, targetId, e.label, projectId);
          }
        }
      }

      await invoke('record_graph_extraction', {
        input: {
          session_id: sessionId,
          model_id: modelId,
          node_count: extractedNodes.length,
          edge_count: extractedEdges.length,
        },
      });

      await fetchGraph();
    } catch (e) {
      console.error('Extraction failed:', e);
      toast.error('Could not build the graph', { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setExtracting(false);
    }
  }, [sessionId, sessionMessages, providers, settings, activeModelId, storeNodes, storeEdges, projectId, addNode, addEdge, fetchGraph]);

  // ─── Display nodes: session-scoped ────────────────────────────────────────

  const displayNodes = useMemo(() => {
    if (!sessionId) return [];
    return getSessionNodes(storeNodes, sessionId);
  }, [storeNodes, sessionId]);

  const displayEdges = useMemo(() => {
    const nodeIds = new Set(displayNodes.map((n) => n.id));
    return storeEdges.filter(
      (e) => nodeIds.has(e.source_id) && nodeIds.has(e.target_id)
    );
  }, [storeEdges, displayNodes]);

  // ─── React Flow nodes with relevance-based visual encoding ────────────────

  useEffect(() => {
    const fNodes: FlowNode[] = displayNodes.map((n) => {
      let relevance = 0.5;
      try {
        const meta = JSON.parse(n.metadata || '{}') as { relevance?: number };
        if (typeof meta.relevance === 'number') relevance = meta.relevance;
      } catch { /* use default */ }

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
  }, [displayNodes]);

  useEffect(() => {
    const fEdges: FlowEdge[] = displayEdges.map((e) => ({
      id: e.id,
      source: e.source_id,
      target: e.target_id,
      label: e.label,
      style: { stroke: '#d4d4d8', strokeWidth: 1 },
      labelStyle: { fontSize: 9, fill: '#a1a1aa' },
      labelBgStyle: { fill: 'transparent' },
    }));
    setFlowEdges(fEdges);
  }, [displayEdges]);

  // ─── Category stats for footer ─────────────────────────────────────────────

  const categoryStats = useMemo(() => {
    const counts: Partial<Record<NodeCategory, number>> = {};
    for (const n of displayNodes) {
      counts[n.category as NodeCategory] = (counts[n.category as NodeCategory] || 0) + 1;
    }
    return Object.entries(counts) as [NodeCategory, number][];
  }, [displayNodes]);

  // ─── Render ────────────────────────────────────────────────────────────────

  const canExtract = !!sessionId && sessionMessages.length > 0;
  const extractButton = (variant: 'outline' | 'default', label: string) => (
    <Button variant={variant} size="sm" onClick={handleExtract} disabled={extracting} className={variant === 'outline' ? 'h-7 px-2 text-xs' : ''}>
      {extracting ? <Spinner /> : <Sparkles />}
      {extracting ? 'Extracting' : label}
    </Button>
  );

  return (
    <div
      className={cn(
        'relative flex shrink-0 flex-col overflow-x-hidden border-l bg-background transition-all duration-200 ease-in-out',
        !graphPanelOpen && 'w-14'
      )}
      style={graphPanelOpen ? { width: `${width}px` } : undefined}
    >
      {graphPanelOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the graph panel"
          className="group absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize hover:bg-primary"
          onMouseDown={handleMouseDown}
        />
      )}

      {graphPanelOpen ? (
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Network className="size-3.5" />
            Knowledge graph
          </div>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={handleAutoLayout} className="h-7 px-2 text-xs" title="Arrange the nodes">
              <Wand2 />
              Layout
            </Button>
            {canExtract && extractButton('outline', 'Extract')}
            <Button variant="ghost" size="icon-sm" onClick={() => toggleGraphPanel()} title="Hide the graph" aria-label="Hide the graph">
              <PanelRightClose />
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-center border-b py-2.5">
          <Button variant="ghost" size="icon" onClick={() => toggleGraphPanel()} title="Show the graph" aria-label="Show the graph">
            <PanelRightOpen />
          </Button>
        </div>
      )}

      {graphPanelOpen && lastIntent && (
        <div className="border-b bg-muted/40 px-3 py-2">
          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground" title={lastIntent}>
            <span className="font-medium text-foreground">Intent: </span>
            {lastIntent}
          </p>
        </div>
      )}

      {graphPanelOpen && (
        <div className="relative flex-1">
          {displayNodes.length === 0 ? (
            <Empty className="absolute inset-0 border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Network />
                </EmptyMedia>
                <EmptyTitle className="text-sm">No graph yet</EmptyTitle>
                <EmptyDescription className="text-xs">
                  Find the people, topics, decisions and ideas in this chat.
                </EmptyDescription>
              </EmptyHeader>
              {canExtract && <EmptyContent>{extractButton('default', 'Extract graph')}</EmptyContent>}
            </Empty>
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.25 }}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              panOnDrag={true}
              zoomOnScroll={true}
              panOnScroll={false}
              deleteKeyCode={null}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} color="var(--border)" size={1} gap={12} />
            </ReactFlow>
          )}
        </div>
      )}

      {graphPanelOpen && categoryStats.length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 border-t px-3 py-2">
          {categoryStats.map(([cat, count]) => (
            <span key={cat} className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: NODE_CATEGORY_COLORS[cat] }} />
              {cat} ({count})
            </span>
          ))}
        </div>
      )}
    </div>
  );
}