import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { useMessageStore } from './messageStore';

/**
 * Runs: the view of a loop that is executing in Rust.
 *
 * The agent loop used to be a recursive closure inside `ChatPage.tsx`, so it
 * died when the page unmounted. Now Rust runs it and sends events, and this
 * store is a viewer. Nothing here drives the model, which is why navigating
 * away no longer stops the work.
 *
 * There is exactly one event listener for the whole app, attached once. Per
 * component listeners would double-count tokens when two views are mounted.
 */

export const RUN_EVENT_CHANNEL = 'run://event';

export type RunStatus = 'running' | 'done' | 'cancelled' | 'failed' | 'capped';

export interface ToolActivity {
  idx: number;
  toolName: string;
  arguments?: string;
  ok?: boolean;
  preview?: string;
  status: 'running' | 'ok' | 'error';
}

/** One source that was offered a place in the prompt. */
export interface SectionReport {
  kind: string;
  label: string;
  included: boolean;
  tokens: number;
  dropped_reason?: string;
}

/** What the assembler decided for this run. */
export interface ContextReport {
  budget_tokens: number;
  used_tokens: number;
  free_tokens: number;
  chars_per_token: number;
  sections: SectionReport[];
  messages_dropped: number;
}

export interface RunState {
  runId: string;
  sessionId: string;
  modelId: string;
  status: RunStatus;
  stepCap: number;
  stepsUsed: number;
  /** Tool names this run can actually use. */
  tools: string[];
  /** What the loop is doing right now, for the status line. */
  activity: string | null;
  toolActivity: ToolActivity[];
  /** What went into the prompt and what was left out. */
  context: ContextReport | null;
  error: string | null;
}

type RunEvent =
  | { kind: 'run_started'; run_id: string; session_id: string; model_id: string; step_cap: number; tools: string[] }
  | { kind: 'context_ready'; run_id: string; report: ContextReport }
  | { kind: 'step_started'; run_id: string; idx: number; step_kind: string; tool_name: string | null }
  | { kind: 'token'; run_id: string; text: string }
  | { kind: 'tool_call'; run_id: string; idx: number; tool_name: string; arguments: string }
  | { kind: 'tool_result'; run_id: string; idx: number; tool_name: string; ok: boolean; preview: string }
  | { kind: 'message_saved'; run_id: string; message_id: string; role: string }
  | {
      kind: 'step_finished';
      run_id: string;
      idx: number;
      status: string;
      detail: string | null;
      prompt_tokens: number | null;
      eval_tokens: number | null;
      done_reason: string | null;
    }
  | { kind: 'run_finished'; run_id: string; status: RunStatus; steps_used: number; error: string | null };

/** The `runs` row as Rust returns it. */
export interface RunRow {
  id: string;
  session_id: string;
  model_id: string;
  status: RunStatus;
  step_cap: number;
  steps_used: number;
  error: string | null;
  started_at: string;
  ended_at: string | null;
}

interface RunStore {
  runs: Record<string, RunState>;
  runIdBySession: Record<string, string>;
  listening: boolean;

  /** Attach the single event listener. Safe to call repeatedly. */
  start: () => Promise<UnlistenFn | undefined>;
  handleEvent: (event: RunEvent) => void;
  runForSession: (sessionId: string) => RunState | undefined;
  cancel: (runId: string) => Promise<void>;
  /** Re-attach to runs that are still going, after a reload. */
  resume: () => Promise<void>;
}

function emptyRun(e: Extract<RunEvent, { kind: 'run_started' }>): RunState {
  return {
    runId: e.run_id,
    sessionId: e.session_id,
    modelId: e.model_id,
    status: 'running',
    stepCap: e.step_cap,
    stepsUsed: 0,
    tools: e.tools,
    activity: 'Thinking',
    toolActivity: [],
    context: null,
    error: null,
  };
}

export const useRunStore = create<RunStore>((set, get) => ({
  runs: {},
  runIdBySession: {},
  listening: false,

  start: async () => {
    if (get().listening) return;
    set({ listening: true });
    try {
      return await listen<RunEvent>(RUN_EVENT_CHANNEL, (event) => {
        get().handleEvent(event.payload);
      });
    } catch (e) {
      // Without the listener the run still completes and still writes to the
      // database; the UI just will not animate. Say so rather than pretending.
      console.error('Could not listen for run events:', e);
      set({ listening: false });
    }
  },

  handleEvent: (event) => {
    const msg = useMessageStore.getState();

    switch (event.kind) {
      case 'run_started': {
        const run = emptyRun(event);
        set((s) => ({
          runs: { ...s.runs, [run.runId]: run },
          runIdBySession: { ...s.runIdBySession, [run.sessionId]: run.runId },
        }));
        msg.setStreamingContent('');
        msg.setStreamingSessionId(run.sessionId);
        msg.setIsStreaming(true);
        break;
      }

      case 'token': {
        msg.appendStreamingContent(event.text);
        break;
      }

      case 'step_started': {
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [event.run_id]: {
                ...run,
                stepsUsed: event.idx,
                activity: event.step_kind === 'tool' ? `Running ${event.tool_name}` : 'Thinking',
              },
            },
          };
        });
        break;
      }

      case 'tool_call': {
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [event.run_id]: {
                ...run,
                toolActivity: [
                  ...run.toolActivity,
                  { idx: event.idx, toolName: event.tool_name, arguments: event.arguments, status: 'running' },
                ],
              },
            },
          };
        });
        break;
      }

      case 'tool_result': {
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [event.run_id]: {
                ...run,
                toolActivity: run.toolActivity.map((t) =>
                  t.idx === event.idx
                    ? { ...t, ok: event.ok, preview: event.preview, status: event.ok ? 'ok' : 'error' }
                    : t
                ),
              },
            },
          };
        });
        break;
      }

      case 'message_saved': {
        // Rust has already written the row. Refetch so the message tree, the
        // variant selection and the tool bubbles all come from one source,
        // then clear the live slot so the text is not shown twice.
        const run = get().runs[event.run_id];
        const sessionId = run?.sessionId;
        if (sessionId) {
          void msg.fetchMessages(sessionId).then(() => {
            if (event.role === 'assistant') useMessageStore.getState().setStreamingContent('');
          });
        }
        break;
      }

      case 'context_ready': {
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return { runs: { ...s.runs, [event.run_id]: { ...run, context: event.report } } };
        });
        break;
      }

      case 'run_finished': {
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [event.run_id]: {
                ...run,
                status: event.status,
                stepsUsed: event.steps_used,
                error: event.error,
                activity: null,
              },
            },
          };
        });
        msg.setIsStreaming(false);
        msg.setStreamingSessionId(null);
        msg.setStreamingContent('');
        break;
      }
    }
  },

  runForSession: (sessionId) => {
    const id = get().runIdBySession[sessionId];
    return id ? get().runs[id] : undefined;
  },

  cancel: async (runId) => {
    // Stopping keeps whatever has already been generated. The loop saves the
    // partial reply before it reports back, which is the opposite of the old
    // behaviour, where stopping overwrote the output with an error string.
    await invoke('cancel_run', { runId });
  },

  resume: async () => {
    try {
      const ids = await invoke<string[]>('active_runs');
      if (ids.length === 0) return;

      const rows = await Promise.all(
        ids.map((id) => invoke<RunRow | null>('get_run', { runId: id }).catch(() => null))
      );

      for (const row of rows) {
        if (!row || row.status !== 'running') continue;
        // Re-register the run so the chat shows it as working. The events
        // still arriving from the loop fill in the rest, and the text already
        // produced is in `messages` because the loop saved it there.
        set((s) => ({
          runs: {
            ...s.runs,
            [row.id]: {
              runId: row.id,
              sessionId: row.session_id,
              modelId: row.model_id,
              status: 'running',
              stepCap: row.step_cap,
              stepsUsed: row.steps_used,
              tools: [],
              activity: 'Working',
              toolActivity: [],
              // The live report is gone after a reload. The chat header reads
              // it back with `get_context_report`.
              context: null,
              error: null,
            },
          },
          runIdBySession: { ...s.runIdBySession, [row.session_id]: row.id },
        }));
      }
    } catch (e) {
      console.error('Could not check for runs still in flight:', e);
    }
  },
}));
