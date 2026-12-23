import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { loadModels } from '@/hooks/useModels';
import { useProviderStore } from './providerStore';
import { useSettingsStore } from './settingsStore';
import { useUiStore } from './uiStore';

/** A model Anukri can get (`Offer` in core/models.rs). */
export interface Offer {
  name: string;
  bytes: number;
}
interface Advice {
  chat: Offer;
  search: Offer;
  /** The model that searches documents is on the server already. */
  search_here: boolean;
  /** Bytes on the graphics card. 0 when it is not known. */
  graphics: number;
}

interface ModelStore {
  advice: Advice | null;
  /** The model that comes in now. */
  coming: { name: string; got: number; size: number } | null;
  error: string | null;

  advise: () => Promise<void>;
  /** Get these models, one after the other. */
  get: (offers: Offer[]) => Promise<void>;
  stop: () => Promise<void>;
}

const endpoint = () => useSettingsStore.getState().settings.ollama_host;

/** Getting a model from inside Anukri, so nobody needs a terminal for it. */
export const useModelStore = create<ModelStore>((set, get) => ({
  advice: null,
  coming: null,
  error: null,

  advise: async () => {
    set({ advice: await invoke<Advice>('model_advice', { endpoint: endpoint() }) });
  },

  get: async (offers) => {
    if (get().coming) return;
    set({ error: null });
    try {
      for (const { name, bytes } of offers) {
        set({ coming: { name, got: 0, size: bytes } });
        await invoke('model_get', { endpoint: endpoint(), name });
        await loadModels();
        if (name === get().advice?.chat.name) {
          useProviderStore.getState().setActiveModel(name);
          await useSettingsStore.getState().updateSetting('default_model', name);
        }
      }
      if (!useUiStore.getState().welcome) toast.success(offers.length > 1 ? 'Your models are ready' : 'Your model is ready', { description: offers.map((o) => o.name).join(', ') });
    } catch (e) {
      if (String(e) !== 'Stopped.') {
        set({ error: String(e) });
        if (!useUiStore.getState().welcome) toast.error('The model is not here yet', { description: String(e) });
      }
    }
    set({ coming: null });
    await get().advise();
  },

  stop: async () => {
    await invoke('model_stop');
  },
}));

void listen<ModelStore['coming']>('model-getting', (e) => useModelStore.setState((s) => (s.coming ? { coming: e.payload } : {})));
