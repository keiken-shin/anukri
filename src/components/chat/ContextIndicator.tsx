import { useEffect, useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Brain } from 'lucide-react';
import { useRunStore, type ContextReport } from '@/stores/runStore';
import { cn } from '@/utils';

/**
 * What actually went into the prompt for this chat's latest run.
 *
 * Before Phase 2 this showed one number, the tokens the last call used,
 * against the whole window, with nothing about where they went. When an answer
 * was wrong because the one file that mattered had been cut, there was no way
 * to tell. Now the pill shows the assembler's own numbers, and opening it lists
 * every source, what it cost, and why anything was left out.
 *
 * The live report comes from the run in flight. After a reload it is read back
 * from the database, so the panel never goes blank just because the event is
 * gone.
 */
export function ContextIndicator({ sessionId }: { sessionId?: string | null }) {
  const live = useRunStore((s) => {
    const id = sessionId ? s.runIdBySession[sessionId] : undefined;
    return id ? s.runs[id]?.context ?? null : null;
  });
  const [stored, setStored] = useState<ContextReport | null>(null);
  const panelId = useId();

  useEffect(() => {
    setStored(null);
    if (!sessionId) return;
    let cancelled = false;
    invoke<ContextReport | null>('get_context_report', { sessionId })
      .then((r) => !cancelled && setStored(r))
      .catch((e) => console.error('Could not read the context report:', e));
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const report = live ?? stored;
  if (!report) return null;

  const pct = report.budget_tokens
    ? Math.min(100, Math.round((report.used_tokens / report.budget_tokens) * 100))
    : 0;
  const cut = report.sections.filter((s) => !s.included).length + (report.messages_dropped > 0 ? 1 : 0);
  const tone = pct >= 90 ? 'red' : pct >= 70 ? 'amber' : 'green';

  const radius = 8;
  const circumference = 2 * Math.PI * radius;

  return (
    <>
      <button
        type="button"
        popoverTarget={panelId}
        className="flex items-center gap-1.5 px-2 py-1 bg-white border border-zinc-200 rounded-full
          shadow-sm text-xs text-zinc-600 hover:bg-zinc-50 transition-colors"
        aria-label={`Context: ${report.used_tokens.toLocaleString()} of ${report.budget_tokens.toLocaleString()} tokens used`}
      >
        <Brain
          className={cn(
            'h-3 w-3',
            tone === 'red' ? 'text-red-500' : tone === 'amber' ? 'text-amber-500' : 'text-green-500'
          )}
        />
        <svg className="h-4 w-4 -rotate-90" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r={radius} fill="none" strokeWidth="2" className="stroke-zinc-100" />
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference - (pct / 100) * circumference}
            className={cn(
              'transition-all duration-500 ease-out',
              tone === 'red' ? 'stroke-red-500' : tone === 'amber' ? 'stroke-amber-500' : 'stroke-green-500'
            )}
          />
        </svg>
        <span className="font-medium tabular-nums">{pct}%</span>
        {cut > 0 && <span className="text-amber-600">· {cut} cut</span>}
      </button>

      <div
        id={panelId}
        popover="auto"
        className="w-80 rounded-lg border border-zinc-200 bg-white p-3 text-xs shadow-lg
          [position-area:block-end_span-inline-start] [position-try-fallbacks:flip-block]
          supports-[position-area:block-end]:[inset:auto]
          supports-[position-area:block-end]:m-0
          supports-[position-area:block-end]:mt-2"
      >
        <p className="mb-2 font-medium text-zinc-700">What went into the prompt</p>

        <ul className="space-y-1">
          {report.sections.map((s) => (
            <li key={s.kind} className="flex items-baseline gap-2">
              <span
                className={cn('h-1.5 w-1.5 shrink-0 rounded-full', s.included ? 'bg-emerald-500' : 'bg-amber-500')}
              />
              <span className={s.included ? 'text-zinc-700' : 'text-zinc-400 line-through'}>{s.label}</span>
              <span className="ml-auto shrink-0 tabular-nums text-zinc-400">{s.tokens.toLocaleString()}</span>
            </li>
          ))}
        </ul>

        {report.sections
          .filter((s) => s.dropped_reason)
          .map((s) => (
            <p key={`${s.kind}-why`} className="mt-1 pl-3.5 text-amber-700">
              {s.label}: {s.dropped_reason}
            </p>
          ))}

        <p className="mt-2 border-t border-zinc-100 pt-2 text-zinc-400">
          {report.used_tokens.toLocaleString()} of {report.budget_tokens.toLocaleString()} tokens used,{' '}
          {report.free_tokens.toLocaleString()} free. Counted at {report.chars_per_token.toFixed(2)} characters
          per token. A quarter of the window is kept back for the answer.
        </p>
      </div>
    </>
  );
}
