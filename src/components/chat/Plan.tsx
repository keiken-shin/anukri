import { useState } from 'react';
import { toast } from 'sonner';
import { Check, ChevronRight, Plus, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { saveTasks, useTasks, type Task } from '@/services/work';
import { useThings } from '@/services/things';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';

const INPUT = 'min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground';

/**
 * The plan for this chat, which the harness owns.
 *
 * The model writes it with `set_tasks` and is shown it on every step. This is
 * the person's side of the same list: they can tick a step off, reword it, or
 * take it out, and the model sees their version on its next step.
 *
 * Writing goes through the same `set_tasks` command the model uses, so there
 * is one set of rules about what a valid list is.
 */
export function Plan({ sessionId }: { sessionId: string }) {
  const tasks = useTasks(sessionId);
  const adding = useUiStore((s) => s.addingStep);
  const setAdding = useUiStore((s) => s.setAddingStep);
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [step, setStep] = useState('');
  const [unfolded, setUnfolded] = useState(false);
  const running = useThings((s) => s.working);

  const save = (next: Task[]) => saveTasks(sessionId, next).catch((e) => toast.error('Could not change the plan', { description: String(e) }));
  const reword = (t: Task) => {
    const now = text.trim();
    setEditing(null);
    if (now && now !== t.text) void save(tasks.map((x) => (x.id === t.id ? { ...x, text: now } : x)));
  };
  const add = () => {
    if (step.trim()) void save([...tasks, { id: `new-${Date.now()}`, text: step.trim(), status: 'todo' } as Task]);
    setStep('');
  };

  const real = tasks.filter((t) => t.status !== 'dropped');
  const done = real.filter((t) => t.status === 'done').length;
  // A finished plan is one line.
  const over = real.length > 0 && done === real.length && !adding;
  const open = !over || unfolded;
  const head = 'flex min-h-6 w-full items-center gap-1.25 rounded-lg pr-2.5 pl-2.5 text-[13px]';
  const count = <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{over ? 'done' : real.length > 0 && `${done} of ${real.length}`}</span>;

  return (
    <section aria-label="Plan">
      {over ? (
        <button type="button" aria-expanded={open} onClick={() => setUnfolded(!open)} className={cn(head, '-my-0.75 h-7.5 cursor-pointer outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring')}>
          <h3 className="font-medium">Plan</h3>
          <ChevronRight className={cn('size-3.5 text-muted-foreground transition-[rotate] duration-200', open && 'rotate-90')} />
          {count}
        </button>
      ) : (
        <div className={head}>
          <h3 className="font-medium">Plan</h3>
          {count}
        </div>
      )}
      {open && (
        <ul className="mt-1">
          {tasks.map((t) => {
            const isDone = t.status === 'done';
            const working = t.status === 'doing';
            return (
              <li key={t.id} className="group/step flex min-h-8.5 items-center gap-2.75 rounded-lg py-1 pr-1.5 pl-2.5 hover:bg-accent">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isDone}
                  disabled={t.status === 'dropped'}
                  onClick={() => save(tasks.map((x) => (x.id === t.id ? { ...x, status: isDone ? 'todo' : 'done' } : x)))}
                  aria-label={isDone ? `Mark "${t.text}" as not done` : `Mark "${t.text}" as done`}
                  className={cn(
                    'relative grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-full transition-colors outline-none after:absolute after:-inset-2 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
                    isDone
                      ? 'bg-primary/16 text-primary'
                      : working
                        ? // It turns only while Anukri works. A step can stay open when the answer ends.
                          cn('before:absolute before:inset-0 before:rounded-full before:border-[1.8px] before:border-primary/22 before:border-t-primary', running && 'before:animate-spin motion-reduce:before:animate-none')
                        : 'inset-ring-[1.5px] inset-ring-input group-hover/step:inset-ring-muted-foreground',
                  )}
                >
                  {isDone && <Check className="size-3.25" />}
                </button>
                {editing === t.id ? (
                  <input
                    autoFocus
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onBlur={() => reword(t)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') reword(t);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    aria-label="Change this step"
                    className={INPUT}
                  />
                ) : (
                  <button
                    type="button"
                    title={`${t.text}\nClick to change`}
                    onClick={() => {
                      setEditing(t.id);
                      setText(t.text);
                    }}
                    className={cn('line-clamp-2 min-w-0 flex-1 cursor-text rounded-sm text-left text-sm break-words outline-none focus-visible:ring-2 focus-visible:ring-ring', isDone && 'text-muted-foreground', working && 'font-medium', t.status === 'dropped' && 'text-muted-foreground line-through opacity-60')}
                  >
                    {t.text}
                  </button>
                )}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => save(tasks.filter((x) => x.id !== t.id))}
                  className="shrink-0 text-muted-foreground opacity-0 group-hover/step:opacity-100 focus-visible:opacity-100"
                  title="Take this out of the plan"
                  aria-label={`Take "${t.text}" out of the plan`}
                >
                  <X />
                </Button>
              </li>
            );
          })}
          <li>
            <label className="flex min-h-8.5 cursor-text items-center gap-2.75 rounded-lg px-2.5 text-muted-foreground hover:bg-accent">
              <Plus className="size-[18px] shrink-0" />
              <input
                key={String(adding)}
                autoFocus={adding}
                value={step}
                onChange={(e) => setStep(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') add();
                  if (e.key === 'Escape') {
                    setStep('');
                    e.currentTarget.blur();
                  }
                }}
                onBlur={() => {
                  add();
                  setAdding(false);
                }}
                placeholder="Add a step"
                aria-label="Add a step"
                className={cn(INPUT, 'text-foreground')}
              />
            </label>
          </li>
        </ul>
      )}
    </section>
  );
}
