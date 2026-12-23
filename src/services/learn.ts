import { invoke } from '@tauri-apps/api/core';
import { useProviderStore } from '@/stores/providerStore';
import { useSettingsStore } from '@/stores/settingsStore';

/** A line the app put in memory. Mirrors `core::learn::Note`. */
export interface Note {
  block: string;
  text: string;
  old: string;
}

/** The server and the chat's model. Rust picks the helper model from Settings. */
function server() {
  const { providers, activeModelId } = useProviderStore.getState();
  const provider = providers.find((p) => p.is_default) || providers[0];
  const endpoint = useSettingsStore.getState().settings.ollama_host || provider?.endpoint;
  if (!endpoint) throw new Error('No model server is set up. Add it in Settings, under Models.');
  if (!activeModelId) throw new Error('No model is chosen. Choose one in the message box.');
  return { endpoint, modelId: activeModelId };
}

/** "Remember this" on one message. */
export const rememberMessage = async (messageId: string) =>
  invoke<Note[]>('remember_message', { messageId, ...server() });

/** Read a chat into the graph. `again` starts from its first message. */
export const readChat = async (sessionId: string, again: boolean) =>
  invoke<[number, number]>('read_chat', { sessionId, again, ...server() });
