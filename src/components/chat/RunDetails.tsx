import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronRight, Scissors } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils';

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
    case 'running':
      return { line: `Working. Step ${run.steps_used} of ${run.step_cap}.`, warn: false };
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

/**
 * What one run did, under the answer it produced.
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
export function RunDetails({ run }: { run: RunRow }) {
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<StepRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const { line, warn } = summarise(run);
  const total = showSeconds(seconds(run.started_at, run.ended_at));

  // A plain answer in one step has nothing to report, and a grey line saying
  // so under every message in a long chat is noise. That case fades in with
  // the other message buttons; anything a person needs to know about - a cap,
  // a failure, a run that took several steps - stays on screen.
  const quiet = run.status === 'done' && run.steps_used <= 1;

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
      className={cn(
        'mt-2',
        quiet &&
          'opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100',
      )}
    >
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className="group/run h-7 max-w-full justify-start gap-1.5 px-1.5 text-xs font-normal text-muted-foreground"
        >
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/run:rotate-90" />
          <span className={cn('truncate', warn && 'text-warning')}>{line}</span>
          {total && <span className="shrink-0 tabular-nums opacity-60">{total}</span>}
        </Button>
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-1 ml-2 border-l-2 pl-4">
        {run.error && (
          <p className="mb-2 text-xs break-words text-destructive">{run.error}</p>
        )}
        <p className="mb-2 text-xs text-muted-foreground">
          {run.model_id} · started {new Date(run.started_at).toLocaleTimeString()}
        </p>

        {failed && <p className="text-xs text-muted-foreground">Could not read the steps.</p>}
        {!failed && steps === null && (
          <p className="text-xs text-muted-foreground">Reading the steps…</p>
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
                    {s.tool_name ?? s.kind}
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
