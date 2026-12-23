import { useCallback, useEffect } from 'react';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { providerRegistry } from '@/providers/registry';

// Loads models from the default provider (health check + list) and seeds the
// active model. Shared by ChatPage and the project workspace chat box.
export function useModels() {
  const { providers, models, modelsLoading, modelsError, activeModelId, setActiveModel } = useProviderStore();
  const host = useSettingsStore((s) => s.settings.ollama_host);

  const reload = useCallback(async () => {
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) return;
    const provider = providerRegistry.createOllama(defaultProvider.id, host || defaultProvider.endpoint);

    useProviderStore.setState({ modelsLoading: true });
    try {
      const health = await provider.healthCheck();
      if (!health.connected) throw new Error(health.error || 'No answer from the server.');
      const fetched = await provider.listModels();
      useProviderStore.setState({ models: fetched, modelsError: null });
      const { activeModelId: active } = useProviderStore.getState();
      const wanted = active || useSettingsStore.getState().settings.default_model;
      const pick = fetched.find((m) => m.id === wanted) ?? fetched[0];
      if (pick && pick.id !== active) setActiveModel(pick.id);
    } catch (e) {
      useProviderStore.setState({ models: [], modelsError: e instanceof Error ? e.message : String(e) });
    } finally {
      useProviderStore.setState({ modelsLoading: false });
    }
  }, [providers, host, setActiveModel]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { models, modelsLoading, modelsError, activeModelId, setActiveModel, reload };
}
