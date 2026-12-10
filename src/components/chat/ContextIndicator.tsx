import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useRunStore, type ContextReport } from '@/stores/runStore';
import { cn } from '@/utils';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/**
 * What actually went into the prompt for this chat's latest run.
 *
 * The pill shows the assembler's own numbers, and opening it lists every
 * source, what it cost, and why anything was left out. The live report comes
 * from the run in flight. After a reload it is read back from the database,
 * so the panel never goes blank just because the event is gone.
 */
export function ContextIndicator({ sessionId }: { sessionId?: string | null }) {
  const live = useRunStore((s) => {
    const id = sessionId ? s.runIdBySession[sessionId] : undefined;
    return id ? s.runs[id]?.context ?? null : null;
  });
  const [stored, setStored] = useState<ContextReport | null>(null);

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
  const tone = pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-warning' : 'text-success';

  // A ring that fills as the window fills: an icon, drawn in the tone color.
  const r = 7;
  const c = 2 * Math.PI * r;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-normal text-muted-foreground"
          aria-label={`Context: ${report.used_tokens.toLocaleString()} of ${report.budget_tokens.toLocaleString()} tokens used`}
        >
          <svg className={cn('size-3.5 -rotate-90', tone)} viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
            <circle
              cx="9"
              cy="9"
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={c - (pct / 100) * c}
              className="transition-[stroke-dashoffset] duration-500 ease-out"
            />
          </svg>
          <span className="font-medium text-foreground tabular-nums">{pct}%</span>
          {cut > 0 && <span className="text-warning">{cut} left out</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 text-xs">
        <div className="space-y-2">
          <p className="text-sm font-medium">What went into the prompt</p>
          <Progress value={pct} aria-label="Context used" />
        </div>
        <ul className="space-y-1.5">
          {report.sections.map((s) => (
            <li key={s.kind} className="flex items-baseline gap-2">
              <span className={cn('size-1.5 shrink-0 rounded-full', s.included ? 'bg-success' : 'bg-warning')} />
              <span className={s.included ? '' : 'text-muted-foreground line-through'}>{s.label}</span>
              <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{s.tokens.toLocaleString()}</span>
            </li>
          ))}
        </ul>
        {report.sections
          .filter((s) => s.dropped_reason)
          .map((s) => (
            <p key={`${s.kind}-why`} className="pl-3.5 text-muted-foreground">
              <span className="font-medium text-foreground">{s.label}:</span> {s.dropped_reason}
            </p>
          ))}
        <Separator />
        <p className="leading-relaxed text-muted-foreground">
          {report.used_tokens.toLocaleString()} of {report.budget_tokens.toLocaleString()} tokens used,{' '}
          {report.free_tokens.toLocaleString()} free. Counted at {report.chars_per_token.toFixed(2)} characters per
          token. A quarter of the window is kept back for the answer.
        </p>
      </PopoverContent>
    </Popover>
  );
}
