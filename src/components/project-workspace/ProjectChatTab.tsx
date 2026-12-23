import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare } from '@/components/icons';
import { ChatInput } from '@/components/chat/ChatInput';
import { DraftRow } from '@/components/drafts/DraftRow';
import type { Draft } from '@/stores/draftStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import { useModels } from '@/hooks/useModels';
import { autoTitle, formatRelativeTime } from '@/utils';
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
  const { models, modelsLoading, activeModelId, setActiveModel, reload } = useModels();

  const [drafts, setDrafts] = useState<Draft[]>([]);
  useEffect(() => {
    let live = true;
    invoke<Draft[]>('list_drafts', { projectId, kind: null, query: null })
      .then((d) => live && setDrafts(d))
      .catch((e) => console.error("Could not read the project's drafts:", e));
    return () => {
      live = false;
    };
  }, [projectId]);

  // Attachments go along with the prompt. They used to be dropped here.
  const handleStart = async (prompt: string, attachments?: string) => {
    const session = await createSession(autoTitle(prompt), activeModelId || undefined, projectId);
    navigate(`/chat/${session.id}`, { state: { initialPrompt: prompt, initialAttachments: attachments } });
  };

  return (
    <div className="px-10 py-8 max-w-3xl mx-auto w-full flex flex-col gap-8">
      <div>
        <ChatInput
          sessionId=""
          projectId={projectId}
          onSend={handleStart}
          models={models}
          selectedModelId={activeModelId}
          onModelChange={setActiveModel}
          onReloadModels={reload}
          modelsLoading={modelsLoading}
          placeholder="Ask about this project's documents"
          dropdownDirection="down"
        />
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

      {drafts.length > 0 && (
        <div>
          <h2 className="section-label mb-2">Drafts</h2>
          <ItemGroup className="gap-1">
            {drafts.map((d) => (
              <DraftRow key={d.id} draft={d} onOpen={() => useUiStore.getState().openDraft({ id: d.id })} />
            ))}
          </ItemGroup>
        </div>
      )}
    </div>
  );
}