import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { IdeaGraph } from '@/components/graph/IdeaGraph';
import { Section } from '@/components/common/Page';
import { MemoryBlocks } from '@/components/memory/MemoryBlocks';
import { Button } from '@/components/ui/button';
import { useGraphStore } from '@/stores/graphStore';
import type { Project } from '@/types';

/** What the app has learned in this workspace: its notes and its graph. */
export function KnowledgeTab({ workspace }: { workspace: Project }) {
  const navigate = useNavigate();
  const { nodes, edges, fetchGraph } = useGraphStore();
  useEffect(() => {
    fetchGraph(workspace.id);
  }, [workspace.id, fetchGraph]);
  const own = nodes.filter((n) => n.project_id === workspace.id);

  return (
    <div className="flex flex-col gap-10">
      <Section
        title="Notes"
        description="These go into every chat here. The app adds to them after an answer, and you can write in them too."
      >
        <MemoryBlocks projectId={workspace.id} isolated={workspace.isolated} />
      </Section>
      <Section
        title="Graph"
        description="The names, decisions and next steps from the chats here, and how they are linked."
        actions={
          own.length > 0 && (
            <Button variant="ghost" size="sm" className="-mr-3 text-muted-foreground" onClick={() => navigate(`/graph?of=${workspace.id}`)}>
              Open the full graph
            </Button>
          )
        }
      >
        <div className="h-96 overflow-hidden rounded-xl border">
          <IdeaGraph
            nodes={own}
            edges={edges}
            view={workspace.id}
            empty="Nothing yet. The graph fills itself as you chat here."
          />
        </div>
      </Section>
    </div>
  );
}
