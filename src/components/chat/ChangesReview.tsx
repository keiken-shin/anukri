import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, ChevronRight, CircleCheck, FileDiff, TriangleAlert, X } from '@/components/icons';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CheckResults, type CheckResult } from './CheckResults';
import { FOLDER_CODE } from './PermissionPrompt';
import { DiffView } from './DiffView';

interface FileChange {
  path: string;
  /** Null for a binary file, where counting lines means nothing. */
  added: number | null;
  removed: number | null;
}

interface ChangeSet {
  run_id: string;
  files: FileChange[];
  diff: string;
  has_changes: boolean;
  applies: boolean;
  blocked_reason: string | null;
}

/** "1 line added, 1 removed", not git's `2 +-`. */
function countsInWords(f: FileChange): string {
  if (f.added === null && f.removed === null) return 'replaced';
  const bits: string[] = [];
  if (f.added) bits.push(`${f.added} ${f.added === 1 ? 'line' : 'lines'} added`);
  if (f.removed) bits.push(`${f.removed} removed`);
  if (bits.length === 0) return 'no lines changed';
  return bits.join(', ');
}

/**
 * What a run changed, and the two buttons that decide its fate.
 *
 * The changes are in a scratch copy of the project, not the project itself.
 * Nothing here has touched the person's files, and the card says so, because
 * the whole value of the worktree is lost if a person cannot tell whether
 * their files have already moved.
 *
 * The diff is collapsed by default. A summary of which files changed is what
 * most decisions need, and a wall of patch text pushes the buttons off screen,
 * which makes a careful person less likely to read it, not more.
 *
 * "Apply" is only offered when the patch still fits. If the person edited the
 * same lines in the meantime, the button would half-apply a change and leave
 * the project in a state nobody chose, so it is replaced by the reason.
 *
 * After "Apply" the folder's own checks run (T9.18), and the card stays to
 * say what they found. They are code of the folder, so the card asks first when
 * this chat has no yes for that yet (T11.1).
 */
interface Checked {
  asks: string[];
  results: CheckResult[];
}

export function ChangesReview({ runId, onChecked }: { runId: string; onChecked: () => void }) {
  const [set, setSet] = useState<ChangeSet | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'apply' | 'discard' | null>(null);
  const [gone, setGone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Null until the changes are applied; 'running' while the checks work.
  const [checks, setChecks] = useState<Checked | 'running' | null>(null);

  useEffect(() => {
    let live = true;
    invoke<ChangeSet>('get_run_changes', { runId })
      .then((s) => {
        if (live) setSet(s);
      })
      // No scratch copy, or nothing changed. Both mean there is nothing to
      // show, which is the ordinary case and not worth saying out loud.
      .catch(() => {
        if (live) setGone(true);
      });
    return () => {
      live = false;
    };
  }, [runId]);

  if (gone || !set || !set.has_changes) return null;

  const check = async (allow: boolean) => {
    setChecks('running');
    setChecks(await invoke<Checked>('run_project_checks', { runId, allow }).catch(() => ({ asks: [], results: [] })));
    onChecked();
  };

  const act = async (what: 'apply' | 'discard') => {
    setBusy(what);
    setFailure(null);
    try {
      await invoke(what === 'apply' ? 'approve_run_changes' : 'discard_run_changes', { runId });
      if (what === 'discard') {
        setGone(true);
        toast('Changes thrown away', { description: 'Your files are as they were.' });
        return;
      }
      await check(false);
    } catch (e) {
      setFailure(String(e));
    } finally {
      setBusy(null);
    }
  };

  const files = set.files;
  const names = files.length === 1 ? files[0].path : `${files.length} files`;

  if (checks !== null) {
    return (
      <div className="min-h-0 shrink-0">
        <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Applied to your files: {names}</p>
            <p className="mt-0.5 text-xs text-muted-foreground" role="status">
              {checks === 'running'
                ? "Running the folder's own checks..."
                : checks.asks.length > 0
                  ? "Nothing is committed. Run the folder's own checks?"
                  : checks.results.length === 0
                    ? 'Nothing is committed. This folder has no checks to run.'
                    : "Nothing is committed. The folder's own checks said:"}
            </p>
            {checks !== 'running' && checks.asks.length > 0 && (
              <>
                <p className="mt-0.5 text-xs text-muted-foreground">{FOLDER_CODE}</p>
                <pre className="mt-3 rounded-md bg-muted/60 px-3 py-2 font-mono text-xs whitespace-pre-wrap">{checks.asks.join('\n')}</pre>
                <Button size="sm" className="mt-3" onClick={() => void check(true)}>
                  Run the checks
                </Button>
              </>
            )}
            {checks !== 'running' && checks.results.length > 0 && (
              <div className="mt-2">
                <CheckResults checks={checks.results} />
              </div>
            )}
          </div>
          <Button variant="ghost" size="icon-sm" onClick={() => setGone(true)} aria-label="Close" title="Close">
            <X />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-0 shrink-0">
      <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <FileDiff className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">
              {files.length === 1 ? '1 file changed' : `${files.length} files changed`}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              In a copy. Your files are untouched until you apply this. Unanswered changes are kept for 30 days.
            </p>

            <ul className="mt-3 space-y-0.5">
              {files.map((f) => (
                <li key={f.path} className="flex items-baseline gap-2 text-xs">
                  <span className="truncate font-mono text-foreground">{f.path}</span>
                  <span className="shrink-0 text-muted-foreground">{countsInWords(f)}</span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="mt-3 flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              {open ? 'Hide the changes' : 'Read the changes'}
            </button>

            {open && (
              <DiffView patch={set.diff} />
            )}

            {!set.applies && set.blocked_reason && (
              <div className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{set.blocked_reason}</span>
              </div>
            )}

            {failure && <p className="mt-3 text-xs text-destructive">{failure}</p>}

            <div className="mt-3 flex items-center gap-2">
              {set.applies && (
                <Button size="sm" disabled={busy !== null} onClick={() => void act('apply')}>
                  {busy === 'apply' ? 'Applying...' : 'Apply to my files'}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void act('discard')}
              >
                {busy === 'discard' ? 'Throwing away...' : 'Throw away'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
