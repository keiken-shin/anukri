import { invoke } from '@tauri-apps/api/core';
import { useSettingsStore } from '@/stores/settingsStore';
import { inSize } from '@/utils';
import type { LLMProvider, ModelInfo, ChatRequest, ChatResponse, HealthCheckResult, OllamaModel } from '@/types';

interface OllamaTagsResponse {
  models: OllamaModel[];
}

interface OllamaChatResponse {
  model: string;
  message: {
    role: string;
    content: string;
    tool_calls?: any[];
    reasoning_content?: string;
    thinking?: string;
  };
  done: boolean;
}

export class OllamaProvider implements LLMProvider {
  id: string;
  name: string;
  type: 'ollama' = 'ollama';
  endpoint: string;

  constructor(id: string, endpoint: string) {
    this.id = id;
    this.name = 'Ollama';
    this.endpoint = endpoint.replace(/\/$/, '');
  }

  /** Every call goes through Rust (core/ollama.rs, `ollama_call`). */
  private call<T>(path: string, body?: unknown): Promise<T> {
    return invoke<T>('ollama_call', { endpoint: this.endpoint, path, body: body ?? null });
  }

  async isConnected(): Promise<boolean> {
    return (await this.healthCheck()).connected;
  }

  async healthCheck(): Promise<HealthCheckResult> {
    try {
      const data = await this.call<{ version: string; server: string }>('api/version');
      return { connected: true, version: data.version, server: data.server };
    } catch (e) {
      return { connected: false, error: String(e) };
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    const data = await this.call<OllamaTagsResponse>('api/tags');

    const models: ModelInfo[] = data.models.map((m) => ({
      id: m.name,
      // llama.cpp can call a model by the whole path of its file.
      name: m.name.replace(/^.*[\\/](?=[^\\/]+\.gguf$)/i, ''),
      displayName: m.name.replace(/^.*[\\/]/, '').replace(/\.gguf$/i, '').split(':')[0],
      provider: this.name,
      providerId: this.id,
      size: m.size ? inSize(m.size) : m.details.parameter_size || undefined,
      bytes: m.size,
      contextLength: undefined,
      vendor: m.details.family || undefined,
      pulledAt: m.modified_at,
      isLocal: true,
    }));

    await Promise.all(
      models.map(async (m) => {
        try {
          const show = await this.call<any>('api/show', { model: m.id });
          // Not known is not the same as nothing.
          m.capabilities = show.capabilities ?? undefined;
          const ctxKey = Object.keys(show.model_info || {}).find((k) => k.endsWith('.context_length'));
          if (ctxKey) m.contextLength = show.model_info[ctxKey];
        } catch {
          // Details are optional; the model still lists.
        }
      })
    );

    // An embedding model (qwen3-embedding, used to search documents) cannot
    // chat. Listed here it became the default chat model once it was the most
    // recently pulled one, and every message then failed. Models that did not
    // report their capabilities are kept.
    // A model that only reads scanned pages (`glm-ocr`, PaddleOCR) says it can
    // complete text, but it cannot talk. It must never be picked for a chat.
    return models.filter((m) => !/ocr/i.test(m.id) && (!m.capabilities?.length || m.capabilities.includes('completion')));
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const data = await this.call<OllamaChatResponse>('api/chat', {
      model: request.model,
      messages: request.messages,
      stream: false,
      // Every call here is a small job. A thinking model would spend a minute
      // on hidden reasoning to write a six-word name.
      think: false,
      tools: request.tools,
      options: { num_ctx: useSettingsStore.getState().settings.ollama_num_ctx || 32768 },
    });

    let content = '';
    const thinking = data.message?.reasoning_content || data.message?.thinking;
    if (thinking) content += `<think>\n${thinking}\n</think>\n\n`;
    content += data.message.content;

    return { content, model: data.model, done: data.done, tool_calls: data.message?.tool_calls } as ChatResponse;
  }
}
