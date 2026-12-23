import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { TriangleAlert } from '@/components/icons';
import { useRunStore, type ContextReport } from '@/stores/runStore';
import { cn } from '@/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { room, TOKENS_PER_PAGE, type Part, type PartId } from './room';

/** One color per part, the same in the bar and the list. */
const COLOR: Record<PartId, string> = {
  tools: 'bg-muted-foreground/60',
  rules: 'bg-foreground',
  memory: 'bg-success',
  drafts: 'bg-primary/45',
  talk: 'bg-primary',
  documents: 'bg-marker',
  // Hatched: room held back, not room used.
  reply:
    '[background:repeating-linear-gradient(135deg,color-mix(in_oklch,var(--color-muted-foreground)_60%,transparent)_0_2px,transparent_2px_5px)]',
};

/** The window as one bar, a piece per part, sized by what it holds. */
function RoomBar({ parts, of, thin }: { parts: Part[]; of: number; thin?: boolean }) {
  const used = parts.reduce((n, p) => n + p.tokens, 0);
  return (
    <span
      role="img"
      aria-label={`${Math.round((used / of) * 100)}% full`}
      className={cn(
        'flex overflow-hidden rounded-[3px] bg-muted ring-1 ring-border ring-inset',
        thin ? 'h-3 w-11 shrink-0 gap-px p-0.5' : 'h-[22px] w-full gap-0.5 p-[3px]',
      )}
    >
      {parts.map((p) => (
        <i
          key={p.id}
          className={cn('block min-w-0.5 shrink-0 rounded-[1px]', COLOR[p.id])}
          style={{ width: `${(p.tokens / of) * 100}%` }}
        />
      ))}
    </span>
  );
}

/**
 * T7.9, need 5 of the brief. How much the model can still take in, in pages,
 * and what it was given this time. The numbers are the assembler's own report
 * of the chat's latest run: live while it runs, read back after a reload.
 */
export function ContextIndicator({ sessionId }: { sessionId?: string | null }) {
  const live = useRunStore((s) => {
    const id = sessionId ? s.runIdBySession[sessionId] : undefined;
    return id ? (s.runs[id]?.context ?? null) : null;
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
  const r = room(report);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn('h-7 gap-2 px-2 text-xs font-normal text-muted-foreground @max-2xs:hidden', r.nearlyFull && 'text-warning')}
          title="See what the model was given"
        >
          <RoomBar parts={r.parts} of={r.windowTokens} thin />
          {/* In a narrow chat box this gives way, so Send stays on screen. */}
          <span className="tabular-nums @max-sm:hidden">
            {r.pagesLeft} {r.pagesLeft === 1 ? 'page' : 'pages'} left
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-96 space-y-3 text-sm">
        <p className="flex items-center gap-3">
          <b className="text-[44px] leading-[44px] font-semibold tracking-tight tabular-nums">{r.pagesLeft}</b>
          <span>
            <span className="block font-medium">pages of room left</span>
            <span className="block text-xs text-muted-foreground">
              The model can hold {r.windowPages} pages at once. {r.percentInUse}% is in use.
            </span>
          </span>
        </p>
        <RoomBar parts={r.parts} of={r.windowTokens} />

        {r.nearlyFull && (
          <div className="flex gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" />
            <p>
              <span className="font-medium">Nearly full.</span> The next long answer may push out the start of this
              conversation.
            </p>
          </div>
        )}

        <div>
          <h3 className="mb-1 font-medium">What the model was given</h3>
          <ul>
            {r.parts.map((p) => (
              <li key={p.id} className="grid grid-cols-[12px_1fr_auto] gap-x-3 border-t py-1.5">
                <i className={cn('mt-1 size-3 rounded-[2px]', COLOR[p.id])} />
                <span className="min-w-0">
                  <span className="block">{p.name}</span>
                  {p.detail && <small className="block text-xs text-muted-foreground">{p.detail}</small>}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{p.pagesText}</span>
              </li>
            ))}
          </ul>
        </div>

        {r.leftOut.length > 0 && (
          <div>
            <h3 className="mb-1 font-medium">What was left out, and why</h3>
            <ul>
              {r.leftOut.map((l) => (
                <li key={l.name} className="border-t py-1.5">
                  <span className="block">{l.name}</span>
                  <small className="block text-xs text-muted-foreground">{l.why}</small>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-xs leading-relaxed text-muted-foreground">
          One page here is about {TOKENS_PER_PAGE} tokens, the unit the model counts in.{' '}
          {Math.round((report.used_tokens + (r.windowTokens - report.budget_tokens)) / TOKENS_PER_PAGE)} pages is{' '}
          {(report.used_tokens + (r.windowTokens - report.budget_tokens)).toLocaleString()} of{' '}
          {r.windowTokens.toLocaleString()} tokens.
        </p>
      </PopoverContent>
    </Popover>
  );
}
