import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useConfirmStore } from '@/stores/confirmStore';
import { inSize } from '@/utils';

type What = 'chats' | 'files' | 'drafts' | 'notes' | 'everything';
type Stored = Record<'chats' | 'files' | 'bytes' | 'drafts' | 'notes' | 'ideas' | 'workspaces', number>;

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
const room = (bytes: number) => (bytes < 1_000_000 ? 'less than 1 MB' : inSize(bytes));

const KINDS: { what: What; title: string; has: (s: Stored) => string | null; warns: string; done: string }[] = [
  {
    what: 'chats',
    title: 'Chats',
    has: (s) => (s.chats ? n(s.chats, 'chat') : null),
    warns: 'All of them go, also those in workspaces and in the archive, with the files you added to them. Your drafts, notes and workspaces stay.',
    done: 'Your chats are deleted',
  },
  {
    what: 'files',
    title: 'Pictures, videos and documents',
    has: (s) => (s.files ? `${n(s.files, 'file')}, ${room(s.bytes)}` : null),
    warns: 'All files that you added to chats and workspaces go. The chats stay, with what was said about the files. Files in a linked folder stay where they are.',
    done: 'Your files are deleted from Anukri',
  },
  {
    what: 'drafts',
    title: 'Drafts',
    has: (s) => (s.drafts ? n(s.drafts, 'draft') : null),
    warns: 'All drafts go, with their older versions. What you saved as a file on your computer stays.',
    done: 'Your drafts are deleted',
  },
  {
    what: 'notes',
    title: 'Notes and graph',
    has: (s) => (s.notes || s.ideas ? `${n(s.notes, 'note')}, ${n(s.ideas, 'idea')}` : null),
    warns: 'Anukri forgets what it knows about you and your work. Your chats stay.',
    done: 'Your notes and the graph are deleted',
  },
];

const TOLD = 'anukri-cleared';

/**
 * Delete, and then load the page again: every part of the app holds some of
 * what is gone, and a fresh page holds none of it.
 */
async function clear(what: What, done?: string) {
  let told: { done?: string; failed?: string } = { done };
  try {
    await invoke('clear_things', { what });
    if (what === 'everything') localStorage.clear();
    // What was typed in the box of a chat, but not sent.
    if (what === 'chats') localStorage.removeItem('anukri-unsent');
  } catch (e) {
    told = { failed: String(e) };
  }
  sessionStorage.setItem(TOLD, JSON.stringify(told));
  location.replace('/');
}

/** After the page came back: say how it went, once. */
export function tellCleared() {
  const told = sessionStorage.getItem(TOLD);
  if (!told) return;
  sessionStorage.removeItem(TOLD);
  const { done, failed } = JSON.parse(told) as { done?: string; failed?: string };
  if (failed) toast.error('Not everything was deleted', { description: failed, duration: Infinity });
  else if (done) toast.success(done);
}

function useStored() {
  const [stored, setStored] = useState<Stored | null>(null);
  useEffect(() => {
    invoke<Stored>('stored_things').then(setStored, (e) => toast.error('Could not see what is stored', { description: String(e) }));
  }, []);
  return stored;
}

function DeleteButton({ label, name, empty, ask }: { label: string; name: string; empty?: boolean; ask: () => Promise<(() => Promise<void>) | false> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={name}
      disabled={empty || busy}
      className="text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/15"
      onClick={async () => {
        const go = await ask();
        if (!go) return;
        setBusy(true);
        await go();
      }}
    >
      {busy ? <Spinner /> : <Trash2 />}
      {busy ? 'Deleting' : label}
    </Button>
  );
}

/** One row for each kind of thing: how much there is, and a button to delete it. */
export function ClearKinds() {
  const stored = useStored();
  const confirm = useConfirmStore((s) => s.confirm);
  return (
    <ul className="flex flex-col gap-1">
      {KINDS.map(({ what, title, has, warns, done }) => {
        const amount = stored && has(stored);
        return (
          <li key={what} className="flex min-h-10 items-center justify-between gap-6">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-sm">
              <span>{title}</span>
              <span className="text-muted-foreground tabular-nums">{stored ? (amount ?? 'None') : ''}</span>
            </div>
            <DeleteButton
              label="Delete"
              name={`Delete: ${title}`}
              empty={!amount}
              ask={async () =>
                (await confirm({ title: `Delete ${amount}?`, message: `${warns} You cannot undo this.`, confirmText: 'Delete', kind: 'danger', careful: true })) &&
                (() => clear(what, done))
              }
            />
          </li>
        );
      })}
    </ul>
  );
}

export function StartLikeNew() {
  const stored = useStored();
  const confirm = useConfirmStore((s) => s.confirm);
  return (
    <DeleteButton
      label="Delete everything"
      name="Delete everything and start like new"
      empty={!stored}
      ask={async () => {
        const all = stored!;
        const amounts = [
          all.chats && n(all.chats, 'chat'),
          all.workspaces && n(all.workspaces, 'workspace'),
          all.files && n(all.files, 'file'),
          all.drafts && n(all.drafts, 'draft'),
          all.notes && n(all.notes, 'note'),
        ].filter(Boolean);
        return (
          (await confirm({
            title: 'Delete everything?',
            message: `${amounts.length ? `${new Intl.ListFormat('en').format(amounts as string[])} will be gone, with your personas and settings` : 'Your personas and settings will be gone'}. Then Anukri starts like on the first day. You cannot undo this.`,
            confirmText: 'Delete everything',
            kind: 'danger',
            careful: true,
          })) && (() => clear('everything'))
        );
      }}
    />
  );
}
