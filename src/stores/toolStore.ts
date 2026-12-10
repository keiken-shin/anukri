import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { ToolDefinition } from '@/types';

/**
 * The tools the model may call.
 *
 * Rust owns this list now. It used to be a hard-coded array in
 * `src/services/toolExecution.ts` holding a single `web_search` entry, which
 * meant the list the user saw and the list the backend could actually run were
 * two separate things that could drift apart. The backend is the only source
 * of truth here.
 *
 * The list depends on the session: the file tools need a project folder, and a
 * tool the model cannot use is not offered at all.
 */
interface ToolStore {
  tools: ToolDefinition[];
  /** Every tool this build knows, offered or not. */
  allNames: string[];
  /** False when the session's project has no folder set. */
  hasWorkspace: boolean;
  loadedFor: string | null;
  isLoading: boolean;
  error: string | null;

  fetchTools: (sessionId?: string | null) => Promise<void>;
}

interface ListToolsResult {
  available: ToolDefinition[];
  all: string[];
  has_workspace: boolean;
}

export const useToolStore = create<ToolStore>((set, get) => ({
  tools: [],
  allNames: [],
  hasWorkspace: false,
  loadedFor: null,
  isLoading: false,
  error: null,

  fetchTools: async (sessionId) => {
    const key = sessionId ?? '';
    // The answer only changes when the session changes, so do not refetch on
    // every render of the picker.
    if (get().loadedFor === key && !get().error) return;

    set({ isLoading: true, error: null });
    try {
      const res = await invoke<ListToolsResult>('list_tools', { sessionId: sessionId ?? null });
      set({
        tools: res.available,
        allNames: res.all,
        hasWorkspace: res.has_workspace,
        loadedFor: key,
        isLoading: false,
      });
    } catch (e) {
      set({ isLoading: false, error: String(e) });
    }
  },
}));
