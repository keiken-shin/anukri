import type { GraphNode } from '@/types';

/** The ideas that this chat named. */
export function ideasOf(nodes: GraphNode[], sessionId: string): GraphNode[] {
  return nodes.filter((n) => {
    try {
      const meta = JSON.parse(n.metadata || '{}');
      return meta.source_session_id === sessionId || !!meta.source_session_ids?.includes(sessionId);
    } catch {
      return false;
    }
  });
}
