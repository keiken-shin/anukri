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

/** A chat model for Anukri's own engine (`Choice` in core/engine.rs). */
export interface Choice {
  name: string;
  to_get: number;
  quick: boolean;
  here: boolean;
}
/** Anukri's own engine (`Engine` in core/engine.rs). */
interface Engine {
  supported: boolean;
  ready: boolean;
  at: string;
  /** The best one is first. */
  choices: Choice[];
  free: number;
  takes: number;
}

interface ModelStore {
  advice: Advice | null;
  /** The model that comes in now. */
  coming: { name: string; got: number; size: number; ours?: boolean; trying?: boolean } | null;
  error: string | null;

  advise: () => Promise<void>;
  /** Get these models, one after the other. */
  get: (offers: Offer[]) => Promise<void>;
  stop: () => Promise<void>;

  engine: Engine | null;
  engineError: string | null;
  look: () => Promise<void>;
  /** Get the engine with this model, try it, and use it. */
  setUp: (name: string) => Promise<void>;
  /** Use the engine that is here. */
  useOwn: () => Promise<void>;
  remove: () => Promise<void>;
}

/** Where Anukri looks for models when nobody chose another place. */
const USUAL = 'http://127.0.0.1:11434';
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
    await invoke(get().coming?.ours ? 'engine_stop' : 'model_stop');
  },

  engine: null,
  engineError: null,

  look: async () => {
    set({ engine: await invoke<Engine>('engine_look') });
  },

  setUp: async (name) => {
    if (get().coming) return;
    set({ engineError: null, coming: { name, got: 0, size: 1, ours: true } });
    try {
      await invoke('engine_set_up', { name });
      const { updateSetting } = useSettingsStore.getState();
      await updateSetting('default_model', name);
      await get().look();
      await get().useOwn();
      if (!useUiStore.getState().welcome) toast.success('Your model is ready');
    } catch (e) {
      // Stopped by the person: nothing to explain.
      if (String(e) !== 'Stopped.') {
        set({ engineError: String(e) });
        if (!useUiStore.getState().welcome) toast.error('The setup did not finish', { description: String(e) });
      }
    }
    set({ coming: null });
    await get().look();
  },

  useOwn: async () => {
    const { engine } = get();
    if (!engine) return;
    const { settings, updateSetting } = useSettingsStore.getState();
    const here = engine.choices.filter((c) => c.here);
    const name = (here.find((c) => c.name === settings.default_model) ?? here[0])?.name;
    if (name) {
      useProviderStore.getState().setActiveModel(name);
      await updateSetting('default_model', name);
    }
    await updateSetting('ollama_host', engine.at);
    await loadModels();
  },

  remove: async () => {
    const used = get().engine?.at === endpoint();
    await invoke('engine_remove');
    if (used) await useSettingsStore.getState().updateSetting('ollama_host', USUAL);
    await get().look();
    await loadModels();
  },
}));

void listen<ModelStore['coming']>('model-getting', (e) => useModelStore.setState((s) => (s.coming ? { coming: e.payload } : {})));
void listen<ModelStore['coming']>('engine-getting', (e) => useModelStore.setState((s) => (s.coming && e.payload ? { coming: { ...e.payload, ours: true } } : {})));
