import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ChevronRight, MemoryIcon, Scissors } from '@/components/icons';
import type { Note } from '@/services/learn';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { toolDid } from '@/utils/toolWords';
import { cn } from '@/utils';
import { CheckResults, type CheckResult } from './CheckResults';

/** One row of the `runs` table, as Rust sends it. */
export interface RunRow {
  id: string;
  session_id: string;
  model_id: string;
  status: 'running' | 'done' | 'cancelled' | 'failed' | 'capped';
  step_cap: number;
  steps_used: number;
  error: string | null;
  started_at: string;
  ended_at: string | null;
  /** Source numbers and quotations in the answer that lead nowhere (T9.22). */
  unfound_sources: number | null;
  /** What the project's checks said after the changes were applied, as JSON. */
  checks: string | null;
  /** The notes the app kept by itself after this answer, as JSON. */
  learned: string | null;
}

/** One row of the `steps` table. */
interface StepRow {
  id: string;
  run_id: string;
  idx: number;
  kind: string;
  tool_name: string | null;
  status: string;
  detail: string | null;
  prompt_tokens: number | null;
  eval_tokens: number | null;
  done_reason: string | null;
  started_at: string;
  ended_at: string | null;
}

function parseList<T>(json: string | null): T[] {
  try {
    return json ? JSON.parse(json) : [];
  } catch {
    return [];
  }
}

/** What the app noted down by itself (T8.1), each with its way back. */
function Remembered({ runId, json }: { runId: string; json: string | null }) {
  const [notes, setNotes] = useState<Note[]>(() => parseList(json));
  useEffect(() => setNotes(parseList(json)), [json]);

  const undo = async (index: number) => {
    try {
      setNotes(await invoke<Note[]>('forget_note', { runId, index }));
    } catch (e) {
      toast.error('Could not take the note back', { description: String(e) });
    }
  };

  if (notes.length === 0) return null;
  return (
    <ul className="mt-0.5 flex flex-col gap-0.5">
      {notes.map((n, i) => (
        <li key={n.text} className="flex items-baseline gap-2 text-xs text-muted-foreground">
          <MemoryIcon className="size-3.5 shrink-0 translate-y-[3px]" />
          <span className="min-w-0">
            {n.old ? 'Note updated' : 'Noted'}: {n.text}{' '}
            <button type="button" onClick={() => undo(i)} className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline" aria-label={`Undo: ${n.text}`}>
              Undo
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Seconds between two RFC 3339 stamps, or null while a step is still open. */
function seconds(from: string, to: string | null): number | null {
  if (!to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

function showSeconds(s: number | null): string {
  if (s === null) return '';
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}

/**
 * Why a run stopped, in words.
 *
 * `capped` and `length` are the two that matter and the two a person cannot
 * work out for themselves. The Phase 0 gate proved a cut-off answer looks
 * exactly like a short one, so it is never left to the reader to guess.
 */
function summarise(run: RunRow): { line: string; warn: boolean } {
  const steps = run.steps_used === 1 ? '1 step' : `${run.steps_used} steps`;
  switch (run.status) {
    case 'done':
      return { line: `Answered in ${steps}.`, warn: false };
    case 'capped':
      return {
        line: `Stopped at the limit of ${run.step_cap} steps, so the answer may be unfinished.`,
        warn: true,
      };
    case 'cancelled':
      return { line: `You stopped this after ${steps}.`, warn: false };
    case 'failed':
      return { line: `Failed after ${steps}.`, warn: true };
    default:
      return { line: `${run.status} after ${steps}.`, warn: false };
  }
}

export const runTime = (run: RunRow) => showSeconds(seconds(run.started_at, run.ended_at));

/** Whether a run has something to say that changes how its answer is read. */
export function needsLook(run: RunRow): boolean {
  return run.status !== 'done' || !!run.error || parseList(run.checks).length > 0;
}

/** What to know about an answer: marks that lead nowhere, and notes taken from it. */
export function RunNotes({ run }: { run: RunRow }) {
  const unfound = run.unfound_sources ?? 0;
  if (run.status === 'running') return null;
  return (
    <>
      {unfound > 0 && (
        <p className="mt-2 text-xs text-warning">
          {unfound === 1 ? '1 source mark or quotation' : `${unfound} source marks or quotations`} in this answer could
          not be found in the documents. Check {unfound === 1 ? 'it' : 'them'} yourself.
        </p>
      )}
      <Remembered runId={run.id} json={run.learned} />
    </>
  );
}

/**
 * What one run did, under the answer it produced or at the end of its steps.
 *
 * The `runs` and `steps` tables have recorded this since Phase 1, and nothing
 * showed it. "It looped forever" and "it stopped at the cap" looked the same
 * from the chat, and an answer cut off by the token limit looked like a short
 * answer. This is the view that makes those three different.
 *
 * The run row comes from the chat, which loads every run of the session in one
 * call. The steps are fetched only when a person opens this, because a long
 * chat has many runs and almost none of them are ever opened.
 */
export function RunDetails({ run, inSteps }: { run: RunRow; inSteps?: boolean }) {
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<StepRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  // While it works, the line under the answer says what it is doing.
  if (run.status === 'running') return null;

  const { line, warn } = summarise(run);
  const checks = parseList<CheckResult>(run.checks);
  const failedChecks = checks.filter((c) => !c.ok).length;
  const total = runTime(run);

  const load = async (next: boolean) => {
    setOpen(next);
    if (!next || steps !== null) return;
    try {
      setSteps(await invoke<StepRow[]>('get_run_steps', { runId: run.id }));
    } catch {
      setFailed(true);
    }
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={load}
    >
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className="group/run -ml-1.5 h-7 max-w-full justify-start gap-1.5 px-1.5 has-[>svg]:px-1.5 text-xs font-normal text-muted-foreground"
        >
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/run:rotate-90" />
          <span className={cn('truncate', warn && 'text-warning')}>{line}</span>
          {checks.length > 0 && (
            <span className={cn('shrink-0', failedChecks && 'text-destructive')}>
              {failedChecks ? `${failedChecks} of ${checks.length} checks failed.` : 'Checks passed.'}
            </span>
          )}
          {/* The steps say it already, at their top. */}
          {total && !inSteps && <span className="shrink-0 tabular-nums opacity-60">{total}</span>}
        </Button>
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-1 ml-2 border-l pl-4">
        {checks.length > 0 && (
          <div className="mb-2">
            <CheckResults checks={checks} />
          </div>
        )}
        {run.error && (
          <p className="mb-2 text-xs break-words text-destructive">{run.error}</p>
        )}
        <p className="mb-2 text-xs text-muted-foreground">
          {run.model_id} · started {new Date(run.started_at).toLocaleTimeString()}
        </p>

        {failed && <p className="text-xs text-muted-foreground">Could not read the steps.</p>}
        {!failed && steps === null && (
          <p className="text-xs text-muted-foreground">Reading the steps...</p>
        )}
        {steps !== null && steps.length === 0 && (
          <p className="text-xs text-muted-foreground">This run recorded no steps.</p>
        )}

        {steps !== null && steps.length > 0 && (
          <ol className="flex flex-col gap-1">
            {steps.map((s) => {
              const cut = s.done_reason === 'length';
              return (
                <li key={s.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">
                    {s.idx}
                  </span>
                  <span
                    className={cn(
                      'font-medium',
                      s.status === 'error' ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {s.tool_name ? toolDid(s.tool_name) : 'Thought and wrote'}
                  </span>
                  {s.status !== 'ok' && (
                    <span className="text-muted-foreground">{s.status}</span>
                  )}
                  <span className="tabular-nums text-muted-foreground">
                    {showSeconds(seconds(s.started_at, s.ended_at))}
                  </span>
                  {(s.prompt_tokens !== null || s.eval_tokens !== null) && (
                    <span className="tabular-nums text-muted-foreground opacity-70">
                      {s.prompt_tokens ?? 0} in / {s.eval_tokens ?? 0} out
                    </span>
                  )}
                  {cut && (
                    <span className="flex items-center gap-1 text-warning">
                      <Scissors className="size-3" />
                      cut off at the token limit
                    </span>
                  )}
                  {s.detail && (
                    <span className="w-full break-words text-muted-foreground">{s.detail}</span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
