import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { RefreshCw } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { readChat } from '@/services/learn';
import { useThings } from '@/services/things';
import { useGraphStore } from '@/stores/graphStore';
import { ideasOf } from '@/utils/ideas';
import { IdeaGraph } from './IdeaGraph';

/** The part of the graph that came from this chat. */
export function ChatGraph({ sessionId }: { sessionId?: string }) {
  const { nodes, edges, fetchGraph } = useGraphStore();
  const projectId = useThings((s) => s.projectId);
  const [reading, setReading] = useState(false);

  useEffect(() => {
    fetchGraph(projectId);
  }, [fetchGraph, projectId]);

  const shown = useMemo(() => (sessionId ? ideasOf(nodes, sessionId) : []), [nodes, sessionId]);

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
    <div className="relative min-h-0 flex-1">
      <IdeaGraph
        nodes={shown}
        edges={edges}
        view={sessionId ?? ''}
        empty={reading ? 'Reading this chat...' : 'Nothing from this chat yet. Ideas appear here as you talk.'}
      />
      {sessionId && (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={readAgain}
          disabled={reading}
          aria-label="Read this chat again"
          title="Read this chat again"
          className="absolute top-2 right-2 text-muted-foreground"
        >
          {reading ? <Spinner /> : <RefreshCw />}
        </Button>
      )}
    </div>
  );
}
