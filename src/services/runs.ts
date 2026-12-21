import { invoke } from '@tauri-apps/api/core';
import type { ChatMessage } from '@/types';

/**
 * Hand a turn to the Rust agent loop.
 *
 * This replaces `runStreamLoop`, the recursive closure that used to live in
 * `ChatPage.tsx`. The call returns as soon as the run has an id: the loop then
 * runs in the background, writes messages to the database, and reports
 * progress through the `run://event` channel that `runStore` listens on.
 *
 * Since Phase 2 the prompt itself is assembled in Rust: persona, memory
 * blocks, project instructions, knowledge-base files and summaries of earlier
 * chats are all read from the database there and fitted to a real token
 * budget. What goes over this call is only the conversation.
 */
export interface StartRunOptions {
  sessionId: string;
  modelId: string;
  /** The conversation only. The system message is built in Rust. */
  messages: ChatMessage[];
  /** The message the first reply hangs off, so the message tree stays intact. */
  parentMessageId?: string | null;
  /** Tool names the user switched on for this chat. */
  toolNames: string[];
  endpoint: string;
  numCtx?: number;
  /** The draft open beside the chat; the model is shown it whole. */
  activeDraftId?: string | null;
}

export async function startRun(opts: StartRunOptions): Promise<string> {
  return invoke<string>('start_run', {
    input: {
      session_id: opts.sessionId,
      model_id: opts.modelId,
      messages: opts.messages,
      parent_message_id: opts.parentMessageId ?? null,
      // `canvas` was a switch for the old artifact prompt; a chat saved with
      // it on still carries the name, and it is not a tool.
      tool_names: opts.toolNames.filter((t) => t !== 'canvas'),
      endpoint: opts.endpoint,
      active_draft_id: opts.activeDraftId ?? null,
      num_ctx: opts.numCtx ?? null,
      step_cap: null,
    },
  });
}
