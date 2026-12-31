import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Play, TriangleAlert, X } from '@/components/icons';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { pagesRead, type Work } from '@/services/work';
import { useRunStore } from '@/stores/runStore';
import { useSessionStore } from '@/stores/sessionStore';

/** What went wrong, for a person who does not know what a step or a token is. */
function whatHappened(run: { status: string; error?: string | null }): { title: string; why: string } | null {
  switch (run.status) {
    case 'stuck':
      return { title: 'This answer is not finished', why: 'Anukri got stuck and stopped.' };
    case 'capped':
      return { title: 'This answer is not finished', why: 'This took very long, so Anukri made a stop.' };
    case 'closed':
      return { title: 'This answer is not finished', why: 'Anukri was closed before it was done.' };
    case 'failed':
      return /cut off/.test(run.error ?? '') ? { title: 'This answer is not finished', why: 'The answer got too long and was cut off.' } : null;
    default:
      return null;
  }
}

/** Whether a run ended in a way that this card explains. */
export const hasNotice = (run: { status: string; error?: string | null }) => whatHappened(run) !== null;

/**
 * An answer that stopped before it was done (T11.33). It stands under the
 * answer until the person goes on or closes it: a message that goes away by
 * itself is one that nobody has read.
 */
export function RunNotice({ run, work, onKeepGoing }: { run: { id: string; status: string; error?: string | null }; work: Work; onKeepGoing: () => void }) {
  const key = `notice-closed:${run.id}`;
  const [closed, setClosed] = useState(() => localStorage.getItem(key) !== null);
  const happened = whatHappened(run);
  if (!happened || closed) return null;
  const read = pagesRead(work.reads);

  return (
    <Alert role="status" className="my-3 rounded-xl pr-11 shadow-sm [&>svg]:text-warning">
      <TriangleAlert />
      <AlertTitle className="line-clamp-none">{happened.title}</AlertTitle>
      <AlertDescription>
        <p>
          {happened.why}
          {read && ` It read ${read}.`}
          {work.notes.length > 0 && ' Your work notes are saved.'}
        </p>
        <Button size="sm" variant="outline" className="mt-1.5" onClick={onKeepGoing}>
          <Play />
          Keep going
        </Button>
      </AlertDescription>
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-2 right-2 text-muted-foreground"
        aria-label="Close this message"
        onClick={() => {
          localStorage.setItem(key, '1');
          setClosed(true);
        }}
      >
        <X />
      </Button>
    </Alert>
  );
}

/** The same news at the top right, for a person who is not in that chat. */
export function RunAlerts() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // Who opens the chat sees the card there.
  useEffect(() => void toast.dismiss(`run${pathname}`), [pathname]);

  useEffect(
    () =>
      useRunStore.subscribe((now, before) => {
        if (now.runs === before.runs) return;
        for (const run of Object.values(now.runs)) {
          if (before.runs[run.runId]?.status !== 'running' || run.status === 'running') continue;
          const chat = `/chat/${run.sessionId}`;
          if (window.location.pathname === chat) continue;
          const happened = whatHappened(run) ?? (run.status === 'failed' ? { title: 'The answer could not be made', why: 'Open the chat to see why.' } : null);
          if (!happened) continue;
          const name = useSessionStore.getState().sessions.find((s) => s.id === run.sessionId)?.title;
          toast.warning(name ? `"${name}" is not finished` : happened.title, {
            id: `run${chat}`,
            description: happened.why,
            duration: Infinity,
            action: { label: 'Open the chat', onClick: () => navigate(chat) },
          });
        }
      }),
    [navigate],
  );
  return null;
}
