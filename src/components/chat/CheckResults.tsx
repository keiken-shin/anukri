import { Check, X } from '@/components/icons';

/** One of the project's own checks (`CheckResult` in core/checks.rs). */
export interface CheckResult {
  command: string;
  ok: boolean;
  output: string;
}

/** What each check said. A failed one shows its output; a passed one hides it. */
export function CheckResults({ checks }: { checks: CheckResult[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {checks.map((c) => (
        <li key={c.command} className="text-xs">
          <details open={!c.ok}>
            <summary className="flex cursor-pointer items-center gap-1.5">
              {c.ok ? <Check className="size-3.5 text-success" /> : <X className="size-3.5 text-destructive" />}
              <span className="font-mono">{c.command}</span>
              <span className="text-muted-foreground">{c.ok ? 'passed' : 'failed'}</span>
            </summary>
            <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted/60 px-3 py-2 font-mono whitespace-pre-wrap">
              {c.output || 'It printed nothing.'}
            </pre>
          </details>
        </li>
      ))}
    </ul>
  );
}
