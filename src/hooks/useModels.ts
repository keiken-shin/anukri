import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { ModelInfo } from '@/types';
import { inSize } from '@/utils';

/** `About` and `Model` in core/provider/mod.rs. */
interface About {
  name: string;
  takes_room: boolean;
  gets_models: boolean;
  wants_key: boolean;
  models: { id: string; bytes: number; family: string; most: number | null; given: number | null; can: string[] | null }[];
}

// llama.cpp can call a model by the whole path of its file.
const lastPart = (id: string) => id.replace(/^.*[\\/]/, '');

const forScreen = (m: About['models'][number]): ModelInfo => ({
  id: m.id,
  name: /\.gguf$/i.test(m.id) ? lastPart(m.id) : m.id,
  displayName: lastPart(m.id).replace(/\.gguf$/i, '').split(':')[0],
  size: m.bytes ? inSize(m.bytes) : undefined,
  bytes: m.bytes || undefined,
  contextLength: m.given ?? m.most ?? undefined,
  vendor: m.family || undefined,
  capabilities: m.can ?? undefined,
});

/** Looks at the model server and its models, and chooses the active one. */
export async function loadModels() {
  const { settings, loaded } = useSettingsStore.getState();
  if (!loaded) return;
  const endpoint = settings.ollama_host;
  // The address can change while a slow server is asked.
  const old = () => useSettingsStore.getState().settings.ollama_host !== endpoint;

  useProviderStore.setState({ modelsLoading: true });
  try {
    const about = await invoke<About>('server_look', { endpoint });
    if (old()) return;
    const models = about.models.map(forScreen);
    useProviderStore.setState({
      server: { name: about.name, takesRoom: about.takes_room, getsModels: about.gets_models, wantsKey: about.wants_key },
      models,
      modelsError: about.wants_key ? 'Your model server asks for a key.' : null,
    });
    const { activeModelId: active, setActiveModel } = useProviderStore.getState();
    const wanted = active || settings.default_model;
    const pick = models.find((m) => m.id === wanted) ?? models[0];
    if (pick && pick.id !== active) setActiveModel(pick.id);
  } catch (e) {
    if (old()) return;
    useProviderStore.setState((s) => ({ server: { ...s.server, wantsKey: false }, models: [], modelsError: String(e) }));
  } finally {
    if (!old()) useProviderStore.setState({ modelsLoading: false });
  }
}

/** The models, loaded for a page that needs them, and again when the server changes. */
export function useModels() {
  const { models, modelsLoading, modelsError, activeModelId, setActiveModel } = useProviderStore();
  const host = useSettingsStore((s) => s.settings.ollama_host);
  const loaded = useSettingsStore((s) => s.loaded);

  useEffect(() => {
    void loadModels();
  }, [loaded, host]);

  return { models, modelsLoading, modelsError, activeModelId, setActiveModel, reload: loadModels };
}
