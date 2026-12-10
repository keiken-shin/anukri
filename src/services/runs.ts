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
  /** A prompt for a UI feature the backend knows nothing about, e.g. Canvas. */
  extraSystem?: string | null;
}

export async function startRun(opts: StartRunOptions): Promise<string> {
  return invoke<string>('start_run', {
    input: {
      session_id: opts.sessionId,
      model_id: opts.modelId,
      messages: opts.messages,
      parent_message_id: opts.parentMessageId ?? null,
      // `canvas` is a prompt instruction, not a tool the backend can run, so it
      // never goes in this list.
      tool_names: opts.toolNames.filter((t) => t !== 'canvas'),
      endpoint: opts.endpoint,
      extra_system: opts.extraSystem ?? null,
      num_ctx: opts.numCtx ?? null,
      step_cap: null,
    },
  });
}

/** The system prompt that turns on the Canvas output panel. */
export const CANVAS_SYSTEM_PROMPT =
  'You have access to an interactive Canvas panel. When asked to create an application, ' +
  'component, or document, you MUST provide the ENTIRE, completely self-contained code in a ' +
  'SINGLE markdown fenced code block (e.g. ```html or ```react). DO NOT break the code into ' +
  'multiple step-by-step snippets or provide partial updates. Output the final, working code ' +
  'all at once so it can be rendered as a single interactive Canvas. IMPORTANT: To help the ' +
  'system track files, you MUST start the code block with a filename comment on the very first ' +
  'line (e.g. <!-- filename="app.html" --> or // filename="utils.js").';
