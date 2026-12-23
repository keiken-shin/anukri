import { useState } from 'react';
import { ShieldQuestion } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useRunStore, type PermissionRequest } from '@/stores/runStore';

/**
 * The question a run stops on before it changes anything.
 *
 * Written plainly on purpose. This is the one screen in the app where a
 * person approves something that touches their files, and a prompt that is
 * hard to read is a prompt that gets clicked through. So:
 *
 * - The heading says what will happen, in words, not a tool name.
 * - The body shows the exact thing: the command as it will be run, or the
 *   text that will be replaced. Never a summary of it.
 * - Neither button is pre-selected and neither is the default on Enter. The
 *   person has to choose.
 *
 * While this is on screen the run in Rust is parked: it is awaiting the
 * answer, not polling. So this must never be closed without sending one.
 * There is no dismiss button for that reason.
 */
export function PermissionPrompt({
  runId,
  request,
}: {
  runId: string;
  request: PermissionRequest;
}) {
  const answerPermission = useRunStore((s) => s.answerPermission);
  const [sending, setSending] = useState(false);

  const answer = async (allow: boolean) => {
    if (sending) return;
    setSending(true);
    try {
      await answerPermission(runId, request.requestId, allow);
    } finally {
      setSending(false);
    }
  };

  const isCommand = request.toolName === 'run_command';

  return (
    <div className="mx-auto w-full max-w-3xl px-8 pt-3 pb-3">
      <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">{request.summary}?</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Nothing has changed in your project yet.
            </p>

            <pre
              className={
                'mt-3 max-h-56 overflow-auto rounded-md bg-muted/60 px-3 py-2 text-xs ' +
                (isCommand
                  ? 'font-mono whitespace-pre-wrap break-all'
                  : 'font-mono whitespace-pre-wrap')
              }
            >
              {request.detail}
            </pre>

            <div className="mt-3 flex items-center gap-2">
              <Button size="sm" disabled={sending} onClick={() => void answer(true)}>
                Allow
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={sending}
                onClick={() => void answer(false)}
              >
                Do not allow
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
