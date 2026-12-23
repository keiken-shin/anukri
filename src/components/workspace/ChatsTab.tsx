import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare } from '@/components/icons';
import { ChatInput } from '@/components/chat/ChatInput';
import { List, ListRow } from '@/components/common/ListRow';
import { Nothing } from '@/components/common/Page';
import { kindOf } from '@/components/drafts/kinds';
import type { Draft } from '@/stores/draftStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import { useModels } from '@/hooks/useModels';
import { autoTitle, formatRelativeTime } from '@/utils';
import type { Session } from '@/types';

/** Ask something new, or go on with a chat or a draft. */
export function ChatsTab({ workspaceId, chats }: { workspaceId: string; chats: Session[] }) {
  const navigate = useNavigate();
  const createSession = useSessionStore((s) => s.createSession);
  const { models, modelsLoading, activeModelId, setActiveModel, reload } = useModels();
  const openDraft = useUiStore((s) => s.openDraft);
  const openId = useUiStore((s) => s.draft?.id);

  const [drafts, setDrafts] = useState<Draft[]>([]);
  useEffect(() => {
    let live = true;
    invoke<Draft[]>('list_drafts', { projectId: workspaceId, kind: null, query: null })
      .then((d) => live && setDrafts(d))
      .catch((e) => console.error('Could not read the drafts:', e));
    return () => {
      live = false;
    };
  }, [workspaceId]);

  // One list, newest first: what someone comes back to is the last thing they
  // worked on, whichever of the two it was.
  const rows = useMemo(
    () =>
      [...chats.map((chat) => ({ at: chat.updated_at, chat })), ...drafts.map((draft) => ({ at: draft.updated_at, draft }))].sort(
        (a, b) => b.at.localeCompare(a.at),
      ),
    [chats, drafts],
  );

  const start = async (prompt: string, attachments?: string) => {
    const session = await createSession(autoTitle(prompt), activeModelId || undefined, workspaceId);
    navigate(`/chat/${session.id}`, { state: { initialPrompt: prompt, initialAttachments: attachments } });
  };

  return (
    <div className="flex flex-col gap-6">
      <ChatInput
        sessionId=""
        projectId={workspaceId}
        onSend={start}
        models={models}
        selectedModelId={activeModelId}
        onModelChange={setActiveModel}
        onReloadModels={reload}
        modelsLoading={modelsLoading}
        placeholder="Ask about this workspace"
        dropdownDirection="down"
      />
      {rows.length === 0 ? (
        <Nothing>No chats yet. Ask something above, and your first one starts.</Nothing>
      ) : (
        <List>
          {rows.map((r) =>
            'chat' in r ? (
              <ListRow
                key={r.chat.id}
                icon={MessageSquare}
                title={r.chat.title}
                end={`${formatRelativeTime(r.at)} ago`}
                onOpen={() => navigate(`/chat/${r.chat.id}`)}
              />
            ) : (
              <ListRow
                key={r.draft.id}
                icon={kindOf(r.draft.kind).icon}
                title={r.draft.title}
                detail={`Draft · Version ${r.draft.latest}`}
                end={`${formatRelativeTime(r.at)} ago`}
                active={openId === r.draft.id}
                onOpen={() => openDraft({ id: r.draft.id })}
              />
            ),
          )}
        </List>
      )}
    </div>
  );
}
