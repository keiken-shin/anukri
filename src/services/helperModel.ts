import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';

/**
 * The model for the small jobs: names, summaries, the graph.
 *
 * The one chosen in Settings, unless the server does not have it: then the
 * chat's own model. A helper that had been removed used to make every small
 * job fail without a word, so chats kept their cut-off names (T9.45).
 */
export function helperModel(): string | null {
  const chosen = useSettingsStore.getState().settings.extraction_model;
  const { models, activeModelId } = useProviderStore.getState();
  return chosen && (models.length === 0 || models.some((m) => m.id === chosen)) ? chosen : activeModelId;
}
