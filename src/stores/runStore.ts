import { create } from 'zustand';
import { DRAFT_TOOLS, draftIdIn } from '@/components/drafts/writes';
import { useDraftStore } from '@/stores/draftStore';
import { useUiStore } from '@/stores/uiStore';
import { useSessionStore } from '@/stores/sessionStore';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Note } from '@/services/learn';
import { useGraphStore } from './graphStore';
import { useMessageStore } from './messageStore';
import { toolDoing } from '@/utils/toolWords';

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

/** `closed`: Anukri was shut while it worked. `stuck`: nothing new came in. */
export type RunStatus = 'running' | 'done' | 'cancelled' | 'failed' | 'capped' | 'stuck' | 'closed';

export interface ToolActivity {
  idx: number;
  toolName: string;
  arguments?: string;
  ok?: boolean;
  preview?: string;
  status: 'running' | 'ok' | 'error';
}

/** One source that was offered a place in the prompt. */
/**
 * A question the run has stopped on.
 *
 * While this is set, the run in Rust is parked: it is awaiting an answer, not
 * polling. Nothing happens until `answerPermission` is called or the run is
 * cancelled, so this must never be dismissed without sending an answer.
 */
export interface PermissionRequest {
  idx: number;
  requestId: string;
  toolName: string;
  /** One line, plain words: "Run cargo test". */
  summary: string;
  /** Exactly what happens on yes. */
  detail: string;
  /** It runs code of the folder, and a yes counts for the rest of this chat. */
  once: boolean;
}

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
  /**
   * What it has written since its last saved message. Kept with the run: one
   * shared place mixed the text of two chats that answered at the same time,
   * and the first to finish took the other's answer off the page (T9.71).
   */
  text: string;
  /** What the loop is doing right now, for the status line. */
  activity: string | null;
  /** Goes up each time findings were written down, so what shows them reads them again. */
  noted: number;
  toolActivity: ToolActivity[];
  /** What went into the prompt and what was left out. */
  context: ContextReport | null;
  error: string | null;
  /** Set while the run is waiting for the person to allow or refuse a tool. */
  pending: PermissionRequest | null;
}

type RunEvent =
  | { kind: 'run_started'; run_id: string; session_id: string; model_id: string; step_cap: number; tools: string[] }
  | { kind: 'context_ready'; run_id: string; report: ContextReport }
  | { kind: 'step_started'; run_id: string; idx: number; step_kind: string; tool_name: string | null }
  | { kind: 'token'; run_id: string; text: string }
  | { kind: 'tool_call'; run_id: string; idx: number; tool_name: string; arguments: string }
  | { kind: 'tool_result'; run_id: string; idx: number; tool_name: string; ok: boolean; preview: string }
  | {
      kind: 'permission_requested';
      run_id: string;
      idx: number;
      request_id: string;
      tool_name: string;
      summary: string;
      detail: string;
      once: boolean;
    }
  | { kind: 'permission_resolved'; run_id: string; idx: number; request_id: string; allowed: boolean }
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
  | { kind: 'run_finished'; run_id: string; status: RunStatus; steps_used: number; error: string | null }
  | { kind: 'learned'; run_id: string; session_id: string; notes: Note[]; ideas: number; links: number }
  | { kind: 'noted'; run_id: string; session_id: string; count: number }
  | { kind: 'named'; run_id: string; session_id: string; title: string };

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
  /** Goes up each time the app keeps something from a chat, so whatever shows it reads it again. */
  learned: number;

  /** Attach the single event listener. Safe to call repeatedly. */
  start: () => Promise<UnlistenFn | undefined>;
  handleEvent: (event: RunEvent) => void;
  /** Put the words that wait on the page. */
  flush: () => void;
  runForSession: (sessionId: string) => RunState | undefined;
  /** Allow or refuse the tool call a run has stopped on. */
  answerPermission: (runId: string, requestId: string, allow: boolean) => Promise<void>;
  cancel: (runId: string) => Promise<void>;
  /** Re-attach to runs that are still going, after a reload. */
  resume: () => Promise<void>;
}

/**
 * Words that came in and are not on the page yet. Drawing the page again for
 * each word froze it: a thought of a minute is drawn whole, 40 times a second.
 */
const waiting = new Map<string, string>();
let flushing: ReturnType<typeof setTimeout> | undefined;
const FLUSH_MS = 80;

function emptyRun(e: Extract<RunEvent, { kind: 'run_started' }>): RunState {
  return {
    runId: e.run_id,
    sessionId: e.session_id,
    modelId: e.model_id,
    status: 'running',
    stepCap: e.step_cap,
    stepsUsed: 0,
    tools: e.tools,
    text: '',
    activity: 'Thinking',
    noted: 0,
    toolActivity: [],
    context: null,
    error: null,
    pending: null,
  };
}

export const useRunStore = create<RunStore>((set, get) => ({
  runs: {},
  runIdBySession: {},
  listening: false,
  learned: 0,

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

  flush: () => {
    clearTimeout(flushing);
    flushing = undefined;
    if (waiting.size === 0) return;
    set((s) => {
      const runs = { ...s.runs };
      for (const [id, text] of waiting) if (runs[id]) runs[id] = { ...runs[id], text: runs[id].text + text };
      return { runs };
    });
    waiting.clear();
  },

  handleEvent: (event) => {
    // Everything else counts on the words before it being there.
    if (event.kind !== 'token') get().flush();
    switch (event.kind) {
      case 'run_started': {
        const run = emptyRun(event);
        set((s) => ({
          runs: { ...s.runs, [run.runId]: run },
          runIdBySession: { ...s.runIdBySession, [run.sessionId]: run.runId },
        }));
        break;
      }

      case 'token': {
        waiting.set(event.run_id, (waiting.get(event.run_id) ?? '') + event.text);
        flushing ??= setTimeout(() => get().flush(), FLUSH_MS);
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
                activity:
                  event.step_kind === 'tool'
                    ? toolDoing(event.tool_name)
                    : event.step_kind === 'recap'
                      ? 'Summarizing the start of this chat'
                      : event.step_kind === 'notes'
                        ? 'Writing down what it found'
                        : 'Thinking',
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
        // A draft was written: tell whatever shows it to read it again, and
        // put it in a tab of its chat. It waits there with a dot: what the
        // person looks at stays.
        if (event.ok && DRAFT_TOOLS.includes(event.tool_name)) {
          const id = draftIdIn(event.preview);
          if (id) {
            useDraftStore.getState().bump(id);
            const chat = get().runs[event.run_id]?.sessionId;
            if (chat) useUiStore.getState().draftWritten(id, `/chat/${chat === useSessionStore.getState().incognito?.id ? 'incognito' : chat}`);
          }
        }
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
        if (!run) break;
        // Only what is in the saved message: the next step may be writing already.
        const saved = event.role === 'assistant' ? run.text.length : 0;
        void useMessageStore
          .getState()
          .fetchMessages(run.sessionId)
          .then(() =>
            set((s) => {
              const now = s.runs[event.run_id];
              return { runs: { ...s.runs, [event.run_id]: { ...now, text: now.text.slice(saved) } } };
            }),
          );
        break;
      }

      case 'permission_requested': {
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [event.run_id]: {
                ...run,
                activity: 'Waiting for you',
                pending: {
                  idx: event.idx,
                  requestId: event.request_id,
                  toolName: event.tool_name,
                  summary: event.summary,
                  detail: event.detail,
                  once: event.once,
                },
              },
            },
          };
        });
        break;
      }

      case 'permission_resolved': {
        // Clear it whoever answered, including another window or a cancel.
        set((s) => {
          const run = s.runs[event.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [event.run_id]: { ...run, pending: null, activity: 'Thinking' },
            },
          };
        });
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
                text: '',
                // A finished run has nothing left to ask. Clearing it here as
                // well means a prompt can never outlive its run and sit on
                // screen with nothing behind it.
                pending: null,
              },
            },
          };
        });
        break;
      }

      case 'noted': {
        set((s) => {
          const run = s.runs[event.run_id];
          return run ? { runs: { ...s.runs, [event.run_id]: { ...run, noted: run.noted + 1, activity: 'Thinking' } } } : s;
        });
        break;
      }

      case 'named': {
        // Rust has written it already.
        useSessionStore.setState((s) => ({
          sessions: s.sessions.map((x) => (x.id === event.session_id ? { ...x, title: event.title } : x)),
        }));
        break;
      }

      case 'learned': {
        set((s) => ({ learned: s.learned + 1 }));
        if (event.ideas + event.links > 0) void useGraphStore.getState().refresh();
        break;
      }
    }
  },

  answerPermission: async (runId, requestId, allow) => {
    // Clear it straight away so the buttons cannot be pressed twice. The
    // run's own `permission_resolved` event will clear it again, which is
    // harmless, and arrives even when another window answered first.
    set((s) => {
      const run = s.runs[runId];
      if (!run || run.pending?.requestId !== requestId) return s;
      return {
        runs: { ...s.runs, [runId]: { ...run, pending: null, activity: 'Thinking' } },
      };
    });
    await invoke('answer_permission', { requestId, allow });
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
              text: '',
              activity: 'Working',
              noted: 0,
              toolActivity: [],
              // Set just after, from `pending_permissions`.
              pending: null,
              // The live report is gone after a reload. The chat header reads
              // it back with `get_context_report`.
              context: null,
              error: null,
            },
          },
          runIdBySession: { ...s.runIdBySession, [row.session_id]: row.id },
        }));
      }

      // A run parked on a permission prompt is waiting on an answer, not
      // polling, so without this the prompt is gone and the run never moves
      // again. Put the question back where it was.
      const waiting = await invoke<
        {
          run_id: string;
          idx: number;
          request_id: string;
          tool_name: string;
          summary: string;
          detail: string;
          once: boolean;
        }[]
      >('pending_permissions').catch(() => []);

      for (const q of waiting) {
        set((s) => {
          const run = s.runs[q.run_id];
          if (!run) return s;
          return {
            runs: {
              ...s.runs,
              [q.run_id]: {
                ...run,
                activity: 'Waiting for you',
                pending: {
                  idx: q.idx,
                  requestId: q.request_id,
                  toolName: q.tool_name,
                  summary: q.summary,
                  detail: q.detail,
                  once: q.once,
                },
              },
            },
          };
        });
      }
    } catch (e) {
      console.error('Could not check for runs still in flight:', e);
    }
  },
}));
