import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { Session } from '@/types';
import { boxKey, INCOGNITO, useComposerStore } from '@/stores/composerStore';
import { useUiStore } from './uiStore';
import { useMessageStore } from '@/stores/messageStore';

interface SessionStore {
  sessions: Session[];
  /** The incognito chat, if there is one. Not in `sessions`, so no list can show it by mistake (T8.27). */
  incognito: Session | null;
  activeSessionId: string | null;
  loading: boolean;

  fetchSessions: () => Promise<void>;
  fetchProjectSessions: (projectId: string) => Promise<Session[]>;
  setActiveSession: (id: string | null) => void;
  createSession: (title?: string, modelId?: string, projectId?: string) => Promise<Session>;
  startIncognito: (modelId: string) => Promise<Session>;
  /** Delete it, with everything in it. */
  endIncognito: () => Promise<void>;
  updateSession: (id: string, data: Partial<Session>) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  searchSessions: (query: string) => Promise<Session[]>;
  forkSession: (sessionId: string, messageIds: string[]) => Promise<string>;
  
  /** Tool switches of a box that has no chat yet, by `boxKey`. */
  pendingTools: Record<string, string[]>;
  /** Switch tools on or off. Kept with the chat, so a restart keeps it. */
  setTools: (key: string, tools: string[], on: boolean) => Promise<void>;
}

/** The optional tools switched on for a chat, or for a box with no chat yet. */
export function toolsOf(state: Pick<SessionStore, 'sessions' | 'pendingTools'>, key: string): string[] {
  const saved = state.sessions.find((s) => s.id === key)?.tools;
  try {
    return saved ? (JSON.parse(saved) as string[]) : (state.pendingTools[key] ?? []);
  } catch {
    return [];
  }
}

export const useSessionStore = create<SessionStore>((set, get) => ({
  sessions: [],
  incognito: null,
  activeSessionId: null,
  loading: false,
  pendingTools: {},

  fetchSessions: async () => {
    set({ loading: true });
    try {
      const sessions = await invoke<Session[]>('get_sessions');
      set({ sessions, loading: false });
    } catch (e) {
      console.error('Failed to fetch sessions:', e);
      set({ loading: false });
    }
  },

  fetchProjectSessions: async (projectId) => {
    const sessions = await invoke<Session[]>('get_project_sessions', { projectId });
    // Merge into the global list so the rest of the app sees them too.
    set((state) => {
      const others = state.sessions.filter((s) => s.project_id !== projectId);
      return { sessions: [...sessions, ...others] };
    });
    return sessions;
  },

  setActiveSession: (id) => set({ activeSessionId: id }),

  createSession: async (title = 'Untitled', modelId?: string, projectId?: string) => {
    const session = await invoke<Session>('create_session', {
      input: { title, model_id: modelId, project_id: projectId },
    });
    // A chat box with no chat yet keeps its tool switches by box. The first
    // message creates the chat, so the switches move to it here, or that
    // message would go out without them (T9.1).
    const { [boxKey('', projectId)]: pending, ...rest } = get().pendingTools;
    if (pending?.length) {
      session.tools = JSON.stringify(pending);
      await invoke('update_session', { id: session.id, input: { tools: session.tools } });
    }
    set((state) => ({ sessions: [session, ...state.sessions], pendingTools: rest }));
    return session;
  },

  startIncognito: async (modelId) => {
    const incognito = await invoke<Session>('create_session', {
      input: { title: 'Incognito chat', model_id: modelId, incognito: true },
    });
    set({ incognito });
    return incognito;
  },

  endIncognito: async () => {
    // Files that were added and not sent belong to no chat yet.
    for (const a of useComposerStore.getState().boxes[INCOGNITO]?.attachments ?? [])
      await invoke(a.type === 'document' ? 'discard_attachment' : 'delete_object', a.type === 'document' ? { objectId: a.objectId } : { id: a.objectId });
    await invoke('end_incognito');
    const id = get().incognito?.id;
    if (id) useMessageStore.getState().clearMessages(id);
    useComposerStore.getState().clear(INCOGNITO);
    // What was open beside it goes too.
    useUiStore.setState(({ places: { [`/chat/${INCOGNITO}`]: _, ...places } }) => ({ places }));
    set(({ pendingTools: { [INCOGNITO]: _, ...pendingTools } }) => ({ incognito: null, pendingTools }));
  },

  updateSession: async (id, data) => {
    await invoke('update_session', { id, input: data });
    set((state) => ({
      sessions: state.sessions.map((s) =>
        // An empty workspace takes the chat out of the one it was in.
        s.id === id ? { ...s, ...data, project_id: (data.project_id ?? s.project_id) || undefined } : s
      ),
    }));
  },

  deleteSession: async (id) => {
    await invoke('delete_session', { id });
    useComposerStore.getState().clear(id);
    set((state) => ({
      sessions: state.sessions.filter((s) => s.id !== id),
      activeSessionId: state.activeSessionId === id ? null : state.activeSessionId,
    }));
  },

  searchSessions: async (query) => {
    if (!query.trim()) return get().sessions;
    return await invoke<Session[]>('search_sessions', { query });
  },

  forkSession: async (sessionId, messageIds) => {
    const newSession = await invoke<Session>('fork_session', {
      input: { session_id: sessionId, message_ids: messageIds },
    });
    set((state) => ({ sessions: [newSession, ...state.sessions] }));
    return newSession.id;
  },

  setTools: async (key, tools, on) => {
    const others = toolsOf(get(), key).filter((t) => !tools.includes(t));
    const next = on ? [...others, ...tools] : others;
    if (get().sessions.some((s) => s.id === key)) await get().updateSession(key, { tools: JSON.stringify(next) });
    else set((state) => ({ pendingTools: { ...state.pendingTools, [key]: next } }));
  },
}));
