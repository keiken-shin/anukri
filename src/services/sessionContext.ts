import { invoke } from '@tauri-apps/api/core';
import type { ChatMessage, LLMProvider, Session, Message } from '@/types';
import { parseThinking } from '@/utils';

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

const TITLE_PROMPT = `You name a chat. Read the exchange and reply with a short title.
Rules: at most six words. No quotation marks, no full stop, no preamble.
Name what the chat is about, not what the person asked for.
Reply with the title and nothing else.`;

/** The longest a generated title may be before it is thrown away. */
const TITLE_MAX_CHARS = 60;

/**
 * Name a chat with the helper model.
 *
 * Until this runs, a chat is called the first fifty characters of the first
 * message, cut mid-word: "https://rust-lang.org/tools/install/ Could you rea".
 * One call to the small model turns that into something a person can scan in a
 * sidebar.
 *
 * Returns null when the model gives back something unusable, and the caller
 * then keeps the cut-off title. A bad title is worse than a plain one.
 */
export async function nameSession(
  messages: ChatMessage[],
  provider: LLMProvider,
  modelId: string
): Promise<string | null> {
  const text = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const content = m.role === 'assistant' ? parseThinking(m.content).content : m.content;
      return `${m.role === 'user' ? 'User' : 'Assistant'}: ${content.slice(0, 2000)}`;
    })
    .join('\n\n');
  if (!text.trim()) return null;

  const response = await provider.chat({
    model: modelId,
    messages: [
      { role: 'system', content: TITLE_PROMPT },
      { role: 'user', content: text },
    ],
    stream: false,
  });

  // A small model often wraps the title in quotes, or answers in a sentence.
  const title = parseThinking(response.content)
    .content.trim()
    .split('\n')[0]
    .replace(/^["'`]+|["'`.]+$/g, '')
    .trim();

  if (!title || title.length > TITLE_MAX_CHARS) return null;
  return title;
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

/**
 * Write a summary for any chat in this project whose cached one is stale.
 *
 * This is all that is left of the old `buildProjectContext`. The prompt
 * itself is now assembled in Rust (`core/context.rs`), which reads the
 * summaries this writes, along with the project instructions, the
 * knowledge-base files and the memory blocks, and fits them to a real token
 * budget.
 *
 * Summarising stays here because it needs another model call, and a call that
 * can take thirty seconds belongs where the user can see it, not inside a run
 * that is already waiting on the model.
 */
export async function refreshSiblingSummaries(opts: {
  projectId: string;
  currentSessionId: string | null;
  provider: LLMProvider;
  modelId: string;
}): Promise<number> {
  const { projectId, currentSessionId, provider, modelId } = opts;

  const stale = (await invoke<Session[]>('get_project_sessions', { projectId }))
    .filter((s) => s.id !== currentSessionId)
    .filter(isStale);

  let written = 0;
  for (const s of stale) {
    try {
      const msgs = await invoke<Message[]>('get_messages', { sessionId: s.id });
      if (msgs.length === 0) continue;
      const chatMsgs: ChatMessage[] = msgs.map((m) => ({ role: m.role, content: m.content }));
      const summary = await summarizeSession(chatMsgs, provider, modelId);
      if (summary) {
        await invoke('set_session_summary', { id: s.id, summary });
        written += 1;
      }
    } catch (e) {
      console.error(`Could not summarise the chat "${s.title}":`, e);
    }
  }
  return written;
}
