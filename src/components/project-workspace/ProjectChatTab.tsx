import { useNavigate } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { ChatInput } from '@/components/chat/ChatInput';
import { useSessionStore } from '@/stores/sessionStore';
import { useModels } from '@/hooks/useModels';
import { formatRelativeTime } from '@/utils';
import type { Session } from '@/types';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';

interface ProjectChatTabProps {
  projectId: string;
  projectSessions: Session[];
}

export function ProjectChatTab({ projectId, projectSessions }: ProjectChatTabProps) {
  const navigate = useNavigate();
  const { createSession } = useSessionStore();
  const { models, modelsLoading, activeModelId, setActiveModel } = useModels();

  // Attachments go along with the prompt. They used to be dropped here.
  const handleStart = async (prompt: string, attachments?: string) => {
    const title = prompt.slice(0, 50).trim() || (attachments ? 'Document chat' : 'Untitled');
    const session = await createSession(title, activeModelId || undefined, projectId);
    navigate(`/chat/${session.id}`, { state: { initialPrompt: prompt, initialAttachments: attachments } });
  };

  return (
    <div className="px-10 py-8 max-w-3xl mx-auto w-full flex flex-col gap-8">
      <div>
        <ChatInput
          sessionId=""
          onSend={handleStart}
          models={models}
          selectedModelId={activeModelId}
          onModelChange={setActiveModel}
          modelsLoading={modelsLoading}
          placeholder="Ask about this project's documents"
          dropdownDirection="down"        />
      </div>

      <div>
        <h2 className="section-label mb-2">Chats</h2>
        {projectSessions.length === 0 ? (
          <Empty className="border border-dashed py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquare />
              </EmptyMedia>
              <EmptyTitle className="text-sm">No chats yet</EmptyTitle>
              <EmptyDescription className="text-xs">Ask something above to start the first one.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-1">
            {projectSessions.map((s) => (
              <Item key={s.id} asChild size="sm" className="hover:bg-accent">
                <button type="button" onClick={() => navigate(`/chat/${s.id}`)}>
                  <ItemMedia variant="icon">
                    <MessageSquare />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle className="w-full truncate font-normal">{s.title}</ItemTitle>
                  </ItemContent>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatRelativeTime(s.updated_at)} ago</span>
                </button>
              </Item>
            ))}
          </ItemGroup>
        )}
      </div>
    </div>
  );
}