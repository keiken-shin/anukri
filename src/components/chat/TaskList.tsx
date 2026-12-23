import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ListChecks, Plus, X } from '@/components/icons';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils';

export interface Task {
  id: string;
  session_id: string;
  idx: number;
  text: string;
  status: 'todo' | 'doing' | 'done' | 'dropped';
  created_at: string;
  updated_at: string;
}

/**
 * The plan for this chat, which the harness owns.
 *
 * The model writes it with `set_tasks` and is shown it on every step. This is
 * the person's side of the same list: they can tick a task off, reword it, or
 * take it out, and the model sees their version on its next step.
 *
 * Writing goes through the same `set_tasks` command the model uses, so there
 * is one set of rules about what a valid list is and no second code path that
 * can disagree with it.
 */
export function TaskList({
  sessionId,
  reloadKey,
  adding,
  onAdding,
}: {
  sessionId: string;
  reloadKey?: string;
  /** The line for a new step is open. An empty list shows only then. */
  adding: boolean;
  onAdding: (open: boolean) => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    let live = true;
    invoke<Task[]>('get_tasks', { sessionId })
      .then((t) => live && setTasks(t))
      .catch(() => live && setTasks([]));
    return () => {
      live = false;
    };
  }, [sessionId, reloadKey]);

  const save = async (next: Task[]) => {
    const before = tasks;
    setTasks(next); // Show the change at once; put it back if the write fails.
    try {
      setTasks(
        await invoke<Task[]>('set_tasks', {
          sessionId,
          tasks: next.map((t) => ({ text: t.text, status: t.status })),
        }),
      );
    } catch (e) {
      setTasks(before);
      toast.error('Could not change the plan', { description: String(e) });
    }
  };

  const setStatus = (id: string, done: boolean) =>
    save(tasks.map((t) => (t.id === id ? { ...t, status: done ? 'done' : 'todo' } : t)));

  const remove = (id: string) => save(tasks.filter((t) => t.id !== id));

  const commitEdit = (id: string) => {
    const text = draft.trim();
    setEditing(null);
    if (!text || text === tasks.find((t) => t.id === id)?.text) return;
    void save(tasks.map((t) => (t.id === id ? { ...t, text } : t)));
  };

  const [newStep, setNewStep] = useState('');
  const add = () => {
    const text = newStep.trim();
    if (!text) return onAdding(false);
    setNewStep('');
    void save([...tasks, { id: `new-${Date.now()}`, text, status: 'todo' } as Task]);
  };

  if (tasks.length === 0 && !adding) return null;

  const left = tasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;

  return (
    <div className="mx-auto w-full max-w-3xl px-8 pb-2">
      <div className="rounded-lg border border-border bg-card p-3 shadow-sm">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <ListChecks className="size-3.5" />
          <span>Plan</span>
          <span className="tabular-nums opacity-70">
            {tasks.length === 0 ? 'The model sees these steps too' : left === 0 ? 'all done' : `${left} left`}
          </span>
          {!adding && (
            <Button variant="ghost" size="sm" className="-my-1 ml-auto h-6 px-1.5 text-xs text-muted-foreground" onClick={() => onAdding(true)}>
              <Plus />
              Add a step
            </Button>
          )}
        </div>

        {/* A long plan must not squeeze the chat box off the screen. Eight
            tasks fit; past that the list scrolls on its own. */}
        <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
          {tasks.map((t) => {
            const done = t.status === 'done';
            const dropped = t.status === 'dropped';
            return (
              <li key={t.id} className="group/task flex items-start gap-2">
                <Checkbox
                  checked={done}
                  disabled={dropped}
                  onCheckedChange={(v) => setStatus(t.id, v === true)}
                  className="mt-0.5 shrink-0"
                  aria-label={done ? `Mark "${t.text}" as not done` : `Mark "${t.text}" as done`}
                />

                {editing === t.id ? (
                  <input
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => commitEdit(t.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitEdit(t.id);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    className="min-w-0 flex-1 rounded-sm bg-muted/60 px-1 text-sm outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(t.id);
                      setDraft(t.text);
                    }}
                    className={cn(
                      'min-w-0 flex-1 text-left text-sm break-words',
                      done && 'text-muted-foreground line-through',
                      dropped && 'text-muted-foreground line-through opacity-60',
                      t.status === 'doing' && 'font-medium',
                    )}
                    title="Click to reword"
                  >
                    {t.text}
                  </button>
                )}

                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => remove(t.id)}
                  className="shrink-0 opacity-0 transition-opacity group-hover/task:opacity-100 focus-visible:opacity-100"
                  title="Take this off the list"
                  aria-label={`Take "${t.text}" off the list`}
                >
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
        {adding && (
          <input
            autoFocus
            value={newStep}
            onChange={(e) => setNewStep(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
              if (e.key === 'Escape') {
                setNewStep('');
                onAdding(false);
              }
            }}
            onBlur={() => {
              add();
              onAdding(false);
            }}
            placeholder="Next step, then Enter"
            aria-label="New step"
            className="mt-1 w-full rounded-sm bg-muted/60 px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        )}
      </div>
    </div>
  );
}
