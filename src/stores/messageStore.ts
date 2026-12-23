import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { Message } from '@/types';

interface MessageStore {
  messagesBySession: Record<string, Message[]>;
  activeVariantIds: Record<string, Record<string, string>>; // session_id -> { parent_id -> selected_child_id }
  streamingContent: string;
  isStreaming: boolean;
  streamingSessionId: string | null;
  abortController: AbortController | null;

  fetchMessages: (sessionId: string) => Promise<void>;
  addMessage: (sessionId: string, role: 'user' | 'assistant' | 'system' | 'tool', content: string, modelId?: string, parentId?: string | null, attachments?: string, tool_calls?: string, tool_call_id?: string) => Promise<Message>;
  setActiveVariant: (sessionId: string, parentId: string, childId: string) => void;
  updateMessage: (id: string, content: string) => Promise<void>;
  deleteMessage: (id: string, sessionId: string) => Promise<void>;
  setStreamingContent: (content: string) => void;
  appendStreamingContent: (chunk: string) => void;
  setIsStreaming: (v: boolean) => void;
  setStreamingSessionId: (id: string | null) => void;
  setAbortController: (ctrl: AbortController | null) => void;
  stopStreaming: () => void;
  clearMessages: (sessionId: string) => void;
}

export const useMessageStore = create<MessageStore>((set, get) => ({
  messagesBySession: {},
  activeVariantIds: {},
  streamingContent: '',
  isStreaming: false,
  streamingSessionId: null,
  abortController: null,

  fetchMessages: async (sessionId) => {
    const ids = (list: Message[] = []) => new Set(list.map((m) => m.id));
    const before = ids(get().messagesBySession[sessionId]);
    const messages = await invoke<Message[]>('get_messages', { sessionId });
    const read = ids(messages);
    set((state) => {
      // A message sent while this was reading is not in the answer. Dropping
      // it left a new project chat on its empty page for the whole first run.
      const sent = (state.messagesBySession[sessionId] ?? []).filter((m) => !before.has(m.id) && !read.has(m.id));
      return { messagesBySession: { ...state.messagesBySession, [sessionId]: [...messages, ...sent] } };
    });
  },

  addMessage: async (sessionId, role, content, modelId, parentId, attachments, tool_calls, tool_call_id) => {
    const msg = await invoke<Message>('create_message', {
      input: { session_id: sessionId, role, content, model_id: modelId, parent_id: parentId, attachments, tool_calls, tool_call_id },
    });
    set((state) => {
      // If we are adding a variant (it shares a parent with existing messages),
      // we auto-select the newly added message as the active variant.
      let newActiveVariants = state.activeVariantIds;
      if (parentId) {
        newActiveVariants = {
          ...state.activeVariantIds,
          [sessionId]: {
            ...(state.activeVariantIds[sessionId] || {}),
            [parentId]: msg.id,
          },
        };
      }
      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: [...(state.messagesBySession[sessionId] || []), msg],
        },
        activeVariantIds: newActiveVariants,
      };
    });
    return msg;
  },

  setActiveVariant: (sessionId, parentId, childId) => {
    set((state) => ({
      activeVariantIds: {
        ...state.activeVariantIds,
        [sessionId]: {
          ...(state.activeVariantIds[sessionId] || {}),
          [parentId]: childId,
        },
      },
    }));
  },

  updateMessage: async (id, content) => {
    await invoke('update_message', { id, content });
    set((state) => {
      const updated: Record<string, Message[]> = {};
      for (const [sid, msgs] of Object.entries(state.messagesBySession)) {
        updated[sid] = msgs.map((m) => m.id === id ? { ...m, content } : m);
      }
      return { messagesBySession: updated };
    });
  },

  deleteMessage: async (id, sessionId) => {
    await invoke('delete_message', { id });
    set((state) => ({
      messagesBySession: {
        ...state.messagesBySession,
        [sessionId]: (state.messagesBySession[sessionId] || []).filter((m) => m.id !== id),
      },
    }));
  },

  setStreamingContent: (content) => set({ streamingContent: content }),
  appendStreamingContent: (chunk) => set((state) => ({ streamingContent: state.streamingContent + chunk })),
  setIsStreaming: (v) => set({ isStreaming: v }),
  setStreamingSessionId: (id) => set({ streamingSessionId: id }),
  setAbortController: (ctrl) => set({ abortController: ctrl }),

  /**
   * Stop anything this store still drives itself.
   *
   * The agent loop is no longer one of those: it runs in Rust, and stopping it
   * goes through `runStore.cancel` so the partial output gets saved first. The
   * abort controller here is only for the side errands that still stream from
   * the webview, such as summarising a session.
   */
  stopStreaming: () => {
    const { abortController } = get();
    if (abortController) abortController.abort();
    set({ isStreaming: false, streamingSessionId: null, abortController: null });
  },

  clearMessages: (sessionId) => {
    set((state) => {
      const updated = { ...state.messagesBySession };
      delete updated[sessionId];
      return { messagesBySession: updated };
    });
  },
}));
