import { useEffect, useState } from 'react';

/**
 * What the run is doing now, in words, with a clock that moves (T9.41).
 *
 * Three bouncing dots were the only sign of life, for up to a minute while a
 * model loads or writes a draft. A count of seconds shows it is not stuck.
 */
export function Working({ activity, first }: { activity: string; first?: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    const from = Date.now();
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    return () => clearInterval(t);
  }, [activity]);

  return (
    <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
      <span role="status">{activity}</span>
      {seconds > 2 && (
        <span className="tabular-nums" aria-hidden>
          {seconds} s
        </span>
      )}
      {first && seconds >= 10 && <span className="text-xs">The first answer takes longer, while the model loads.</span>}
    </div>
  );
}
