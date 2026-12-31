import type { Message } from '@/types';
import type { StepEvent } from './stepRows';
import { parseThinking } from '.';

/** What messages of the model hold: the steps before the answer (thoughts, tool calls and their results), and the answer. */
export function answerOf(messages: Message[], streamingContent?: string) {
  const events: StepEvent[] = [];
  let finalContent = '';
  let finalMessage: Message | null = null;

  for (const msg of messages) {
    if (msg.role === 'tool') {
      const name = (msg as { name?: string }).name;
      // The newest one: a server without ids for its calls leaves both empty.
      const parentCall = [...events].reverse().find((e): e is Extract<StepEvent, { type: 'tool_call' }> => e.type === 'tool_call' && e.calls.some((tc: any) => (tc.id ?? null) === (msg.tool_call_id ?? null)));
      if (parentCall) parentCall.results.push({ content: msg.content, tool_call_id: msg.tool_call_id, name });
      else events.push({ type: 'tool_result', content: msg.content, id: msg.id, name: name || msg.tool_call_id || undefined });
    } else if (msg.role === 'assistant') {
      const { thinking, content } = parseThinking(msg.content);
      if (thinking) events.push({ type: 'thought', content: thinking, id: msg.id + '-think' });
      let toolCalls = [];
      try {
        if (msg.tool_calls) toolCalls = JSON.parse(msg.tool_calls);
      } catch {
        toolCalls = [];
      }
      if (toolCalls.length > 0) events.push({ type: 'tool_call', calls: toolCalls, id: msg.id + '-calls', results: [] });
      if (content) {
        finalContent = content;
        finalMessage = msg;
      }
    }
  }

  let isStreamThinking = false;
  let isWriting = false;
  if (streamingContent !== undefined) {
    const { thinking, content, isThinking } = parseThinking(streamingContent);
    isStreamThinking = isThinking;
    if (thinking) events.push({ type: 'thought', content: thinking, id: 'stream-think', live: isThinking });
    if (content) finalContent = content;
    isWriting = !!content;
  }
  return { events, finalContent, finalMessage: finalMessage as Message | null, isStreamThinking, isWriting };
}
