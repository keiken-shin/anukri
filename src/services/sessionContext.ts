import { invoke } from '@tauri-apps/api/core';
import type { ChatMessage, LLMProvider, Session, Message } from '@/types';
import { parseThinking } from '@/utils';
import { useRunStore } from '@/stores/runStore';

const SUMMARY_PROMPT = `You summarize a chat conversation for future reference.
Write 2-4 sentences capturing the key topics, questions, decisions, and conclusions.
Be specific and factual. Return only the summary text, no preamble.`;

/** One LLM call to summarize a single session's conversation. */
export async function summarizeSession(
  messages: ChatMessage[],
  provider: LLMProvider,
  modelId: string
): Promise<string> {
  const conversationText = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const content = m.role === 'assistant' ? parseThinking(m.content).content : m.content;
      return `${m.role === 'user' ? 'User' : 'Assistant'}: ${content}`;
    })
    .join('\n\n');

  const response = await provider.chat({
    model: modelId,
    messages: [
      { role: 'system', content: SUMMARY_PROMPT },
      { role: 'user', content: `Summarize this conversation:\n\n${conversationText}` },
    ],
    stream: false,
  });

  return parseThinking(response.content).content.trim();
}

function isStale(s: Session): boolean {
  if (!s.summary || !s.summary_updated_at) return true;
  return new Date(s.summary_updated_at).getTime() < new Date(s.updated_at).getTime();
}

const FILE_SUMMARY_PROMPT = `You are a technical assistant. Summarize the following file contents for future reference.
Provide a concise, high-level overview of what this file is, its purpose, and its key components or functions.
Return only the summary text, no preamble or conversational filler.`;

export async function summarizeFile(
  fileText: string,
  provider: LLMProvider,
  modelId: string
): Promise<string> {
  const response = await provider.chat({
    model: modelId,
    messages: [
      { role: 'system', content: FILE_SUMMARY_PROMPT },
      { role: 'user', content: `File contents:\n\n${fileText.slice(0, 16000)}` },
    ],
    stream: false,
  });

  return parseThinking(response.content).content.trim();
}

let refreshing = false;

/**
 * Write a summary for any chat in this project whose cached one is stale.
 *
 * This is all that is left of the old `buildProjectContext`. The prompt
 * itself is now assembled in Rust (`core/context.rs`), which reads the
 * summaries this writes, along with the project instructions, the
 * knowledge-base files and the memory blocks, and fits them to a real token
 * budget.
 *
 * Runs in the background when a project is opened and after each answer. It
 * used to run before the question was sent, so the person waited for it. It
 * stops as soon as an answer starts: that needs the same model server.
 */
export async function refreshSiblingSummaries(opts: {
  projectId: string;
  currentSessionId: string | null;
  provider: LLMProvider;
  modelId: string;
}): Promise<void> {
  const { projectId, currentSessionId, provider, modelId } = opts;
  if (refreshing) return;
  refreshing = true;
  try {
    const sessions = await invoke<Session[]>('get_project_sessions', { projectId });
    for (const s of sessions.filter((x) => x.id !== currentSessionId && isStale(x))) {
      if (Object.values(useRunStore.getState().runs).some((r) => r.status === 'running')) return;
      const msgs = await invoke<Message[]>('get_messages', { sessionId: s.id });
      if (msgs.length === 0) continue;
      const summary = await summarizeSession(msgs.map((m) => ({ role: m.role, content: m.content })), provider, modelId);
      if (summary) await invoke('set_session_summary', { id: s.id, summary });
    }
  } catch (e) {
    // The next answer tries again; the prompt goes without until then.
    console.error('Could not summarize the other chats:', e);
  } finally {
    refreshing = false;
  }
}
