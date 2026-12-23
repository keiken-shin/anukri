import { useEffect } from 'react';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { providerRegistry } from '@/providers/registry';

/** Loads the models from the default provider (health check + list), and seeds the active one. */
export async function loadModels() {
  const { providers } = useProviderStore.getState();
  const defaultProvider = providers.find((p) => p.is_default) || providers[0];
  if (!defaultProvider) return;
  const host = useSettingsStore.getState().settings.ollama_host;
  const provider = providerRegistry.createOllama(defaultProvider.id, host || defaultProvider.endpoint);

  useProviderStore.setState({ modelsLoading: true });
  try {
    const health = await provider.healthCheck();
    if (!health.connected) throw new Error(health.error || 'No answer from the server.');
    const fetched = await provider.listModels();
    useProviderStore.setState({ models: fetched, server: health.server || 'Ollama', modelsError: null });
    const { activeModelId: active, setActiveModel } = useProviderStore.getState();
    const wanted = active || useSettingsStore.getState().settings.default_model;
    const pick = fetched.find((m) => m.id === wanted) ?? fetched[0];
    if (pick && pick.id !== active) setActiveModel(pick.id);
  } catch (e) {
    useProviderStore.setState({ models: [], modelsError: e instanceof Error ? e.message : String(e) });
  } finally {
    useProviderStore.setState({ modelsLoading: false });
  }
}

/** The models, loaded for a page that needs them, and again when the server changes. */
export function useModels() {
  const { providers, models, modelsLoading, modelsError, activeModelId, setActiveModel } = useProviderStore();
  const host = useSettingsStore((s) => s.settings.ollama_host);

  useEffect(() => {
    void loadModels();
  }, [providers, host]);

  return { models, modelsLoading, modelsError, activeModelId, setActiveModel, reload: loadModels };
}
