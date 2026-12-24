import { useEffect, useRef } from 'react';
import { Check, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { InputGroupButton } from '@/components/ui/input-group';
import { Spinner } from '@/components/ui/spinner';
import { useDictationStore } from '@/stores/dictationStore';
import { clock } from '@/services/fileText';

/** Stands in the place of the buttons under the message while you talk (T8.20). */
export function DictationBar({ onDone }: { onDone: () => void }) {
  const { state, secs, levels, cancel } = useDictationStore();
  return (
    <div className="flex w-full items-center gap-3">
      <Button variant="ghost" size="icon-sm" onClick={() => void cancel()} title="Stop, and throw it away (Esc)" aria-label="Stop, and throw it away">
        <X />
      </Button>
      <span role="status" className="shrink-0 text-xs font-normal text-foreground">
        {state === 'starting' ? 'Opening the microphone' : state === 'writing' ? 'Writing what you said' : 'Listening'}
      </span>
      {state === 'listening' ? (
        <>
          <div aria-hidden className="flex h-6 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
            {levels.map((l, i) => (
              // From the end, so each bar stays itself while the row moves on.
              <span key={levels.length - i} className="w-1 shrink-0 rounded-full bg-primary" style={{ height: `${Math.min(100, 14 + Math.sqrt(l) * 190)}%` }} />
            ))}
          </div>
          <span className="shrink-0 font-mono text-xs font-normal tabular-nums">{clock(Math.floor(secs))}</span>
        </>
      ) : (
        <span className="flex-1" />
      )}
      <InputGroupButton
        variant="default"
        size="icon-xs"
        className="rounded-full"
        onClick={onDone}
        disabled={state !== 'listening'}
        title="Done (Enter)"
        aria-label="Done, write what I said"
      >
        {state === 'listening' ? <Check /> : <Spinner />}
      </InputGroupButton>
    </div>
  );
}

/** What you said so far. Not in the message yet, because it can still change. */
export function DictatedWords() {
  const words = useDictationStore((s) => s.words);
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [words]);
  if (!words) return null;
  return (
    <p ref={box} className="max-h-28 overflow-y-auto px-1 text-sm leading-relaxed font-normal text-muted-foreground">
      {words}
    </p>
  );
}
