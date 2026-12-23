import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { GraphIcon, RefreshCw, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { readChat } from '@/services/learn';
import { useGraphStore } from '@/stores/graphStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import type { GraphNode } from '@/types';
import { IdeaGraph } from './IdeaGraph';

/** Whether this chat is one of those that named the idea. */
function saidIn(node: GraphNode, sessionId: string): boolean {
  try {
    const meta = JSON.parse(node.metadata || '{}');
    return meta.source_session_id === sessionId || !!meta.source_session_ids?.includes(sessionId);
  } catch {
    return false;
  }
}

/** The part of the graph that came from the chat beside it. */
export function KnowledgeGraphPanel() {
  const { nodes, edges, fetchGraph } = useGraphStore();
  const toggleGraphPanel = useUiStore((s) => s.toggleGraphPanel);
  const sessionId = useLocation().pathname.match(/\/chat\/([^/]+)/)?.[1];
  const projectId = useSessionStore((s) => s.sessions.find((x) => x.id === sessionId)?.project_id) ?? undefined;
  const [reading, setReading] = useState(false);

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

  const shown = useMemo(() => (sessionId ? nodes.filter((n) => saidIn(n, sessionId)) : []), [nodes, sessionId]);

  const readAgain = async () => {
    if (!sessionId) return;
    setReading(true);
    try {
      const [ideas] = await readChat(sessionId, true);
      await useGraphStore.getState().refresh();
      if (ideas === 0) toast.info('Nothing new found in this chat');
    } catch (e) {
      toast.error('Could not read the chat', { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setReading(false);
    }
  };

  return (
    <div
      className="relative flex shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm"
      style={{ width: `${width}px` }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the graph panel"
        className="group absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize hover:bg-primary"
        onMouseDown={handleMouseDown}
      />
      <div className="flex h-14 shrink-0 items-center gap-2 border-b pr-3 pl-4">
        <GraphIcon className="size-[18px] shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">From this chat</span>
        {sessionId && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={readAgain}
            disabled={reading}
            aria-label="Read this chat again"
            title="Read this chat again"
            className="text-muted-foreground"
          >
            {reading ? <Spinner /> : <RefreshCw />}
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" onClick={toggleGraphPanel} title="Close" aria-label="Close the graph" className="text-muted-foreground">
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <IdeaGraph
          nodes={shown}
          edges={edges}
          view={sessionId ?? ''}
          empty={reading ? 'Reading this chat...' : 'Nothing from this chat yet. The app adds ideas after an answer.'}
        />
      </div>
    </div>
  );
}
