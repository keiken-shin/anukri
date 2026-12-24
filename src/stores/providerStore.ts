import { create } from 'zustand';
import type { ModelInfo } from '@/types';

/** What the screen knows about the model server (`About` in core/provider). */
export interface Server {
  /** 'Ollama', 'LM Studio', 'llama.cpp', or 'Model server' for another one. For words only. */
  name: string;
  /** It takes the size of the context window from us. */
  takesRoom: boolean;
  /** Anukri can ask it to get a model. */
  getsModels: boolean;
  /** It asks for a key, and has none or a wrong one from us. */
  wantsKey: boolean;
}

interface ProviderStore {
  server: Server;
  /** The chat models the server has. */
  models: ModelInfo[];
  /** Why the models cannot be used now, or null. */
  modelsError: string | null;
  activeModelId: string | null;
  modelsLoading: boolean;

  setActiveModel: (modelId: string) => void;
}

export const useProviderStore = create<ProviderStore>((set) => ({
  server: { name: 'Ollama', takesRoom: true, getsModels: true, wantsKey: false },
  models: [],
  modelsError: null,
  activeModelId: null,
  modelsLoading: false,

  setActiveModel: (modelId) => set({ activeModelId: modelId }),
}));
