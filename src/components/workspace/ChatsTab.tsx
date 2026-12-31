import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare, Pin } from '@/components/icons';
import { ChatInput } from '@/components/chat/ChatInput';
import { ChatMenu } from '@/components/chat/ChatMenu';
import { RenameInput } from '@/components/common/ItemMenu';
import { List, ListRow } from '@/components/common/ListRow';
import { Nothing } from '@/components/common/Page';
import { kindName, kindOf } from '@/components/drafts/kinds';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import { useChoose } from '@/hooks/useChoose';
import { useSessionStore } from '@/stores/sessionStore';
import { frontDraft, useUiStore } from '@/stores/uiStore';
import { useModels } from '@/hooks/useModels';
import { autoTitle, formatRelativeTime } from '@/utils';
import type { Session } from '@/types';

const pinned = (r: { chat: Session } | { draft: Draft }) => Number('chat' in r && r.chat.is_pinned);

/** Ask something new, or go on with a chat or a draft. */
export function ChatsTab({ workspaceId, chats }: { workspaceId: string; chats: Session[] }) {
  const navigate = useNavigate();
  const { chosen, click } = useChoose();
  const { createSession, updateSession } = useSessionStore();
  const [renaming, setRenaming] = useState<string | null>(null);
  const { models, modelsLoading, activeModelId, setActiveModel, reload } = useModels();
  const openDraft = useUiStore((s) => s.openDraft);
  const openId = useUiStore((s) => frontDraft(s)?.id);

  const [drafts, setDrafts] = useState<Draft[]>([]);
  // A new draft, or a new version, moves to the top.
  const revisions = useDraftStore((s) => s.revision);
  useEffect(() => {
    let live = true;
    invoke<Draft[]>('list_drafts', { projectId: workspaceId, kind: null, query: null })
      .then((d) => live && setDrafts(d))
      .catch((e) => console.error('Could not read the drafts:', e));
    return () => {
      live = false;
    };
  }, [workspaceId, revisions]);

  // One list, newest first: what someone comes back to is the last thing they
  // worked on, whichever of the two it was. A pinned chat stays on top.
  const rows = useMemo(
    () =>
      [...chats.map((chat) => ({ at: chat.updated_at, chat })), ...drafts.map((draft) => ({ at: draft.updated_at, draft }))].sort(
        (a, b) => pinned(b) - pinned(a) || b.at.localeCompare(a.at),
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
                icon={r.chat.is_pinned ? Pin : MessageSquare}
                title={r.chat.title}
                end={`${formatRelativeTime(r.at)} ago`}
                chatId={r.chat.id}
                  chosen={chosen(r.chat.id)}
                  onOpen={click(r.chat.id, () => navigate(`/chat/${r.chat.id}`))}
                editing={
                  renaming === r.chat.id && (
                    <RenameInput
                      initial={r.chat.title}
                      onDone={(title) => {
                        setRenaming(null);
                        if (title) void updateSession(r.chat.id, { title });
                      }}
                    />
                  )
                }
                menu={(dots) => <ChatMenu chat={r.chat} trigger={dots} onRename={() => setRenaming(r.chat.id)} />}
              />
            ) : (
              <ListRow
                key={r.draft.id}
                icon={kindOf(r.draft.kind).icon}
                title={r.draft.title}
                detail={`Draft · ${kindName(r.draft)}`}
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
