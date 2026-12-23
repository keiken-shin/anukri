import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { Provider, ModelInfo } from '@/types';

interface ProviderStore {
  providers: Provider[];
  /** The chat models the server has. */
  models: ModelInfo[];
  /** Which program runs them: 'Ollama', 'LM Studio', 'llama.cpp' or 'Model server'. */
  server: string;
  /** Why the server could not be reached, or null. */
  modelsError: string | null;
  activeModelId: string | null;
  loading: boolean;
  modelsLoading: boolean;

  fetchProviders: () => Promise<void>;
  updateProvider: (id: string, data: Partial<Provider>) => Promise<void>;
  setActiveModel: (modelId: string) => void;
}

export const useProviderStore = create<ProviderStore>((set) => ({
  providers: [],
  models: [],
  server: 'Ollama',
  modelsError: null,
  activeModelId: null,
  loading: false,
  modelsLoading: false,

  fetchProviders: async () => {
    set({ loading: true });
    try {
      const providers = await invoke<Provider[]>('get_providers');
      set({ providers, loading: false });
    } catch (e) {
      console.error('Failed to fetch providers:', e);
      set({ loading: false });
    }
  },

  updateProvider: async (id, data) => {
    await invoke('update_provider', { id, input: data });
    set((state) => ({
      providers: state.providers.map((p) =>
        p.id === id ? { ...p, ...data } : p
      ),
    }));
  },

  setActiveModel: (modelId) => set({ activeModelId: modelId }),
}));
