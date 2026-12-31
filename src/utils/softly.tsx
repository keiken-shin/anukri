import { lazy, useLayoutEffect, useState, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, type Location } from 'react-router-dom';

/**
 * Soft changes of what is on the screen (T9.98).
 *
 * The old picture stays until the new one is complete, and then the two blend.
 * Without this the old page goes at once, and an empty sheet flashes up before
 * the new one is there. How it looks is in index.css, "Soft changes".
 *
 * A stage is the part of the window that changes: `data-stage="page"` is the
 * page with its tabs and the overview. Everything outside of it stays alive.
 */
type Change = () => void;

/** The longest the old picture waits. After it, late things come in late. */
const PATIENCE = 400;

type Stage = HTMLElement & Partial<Pick<Document, 'startViewTransition'>>;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const holds = new Set<Promise<unknown>>();
const waiting = new Map<string, Change[]>();
const changing = new Set<string>();
const running = new Map<string, ViewTransition>();

/** Something the page must have before it shows itself, such as its messages. */
export function hold<T>(work: Promise<T>): Promise<T> {
  holds.add(work);
  const done = () => void holds.delete(work);
  work.then(done, done);
  return work;
}

async function complete() {
  const end = performance.now() + PATIENCE;
  // What was read can make the page ask for more, so it must stay quiet for a moment.
  do {
    await Promise.race([Promise.allSettled([...holds]), pause(end - performance.now())]);
    await pause(20);
  } while (holds.size > 0 && performance.now() < end);
}

/** `toPage`: it leads to another page, so the words may move. Else they stand still. */
export function softly(change: Change, stage = 'page', toPage = false) {
  const el = document.querySelector<Stage>(`[data-stage="${stage}"]`);
  // Part of a change that is on its way, or under the film of the first start.
  if (!el || changing.has(stage) || el.closest('[inert]') || !el.startViewTransition) return change();
  if (toPage) el.dataset.toPage = '';
  const others = waiting.get(stage);
  if (others) return void others.push(change);

  const all = [change];
  waiting.set(stage, all);
  const t = el.startViewTransition(async () => {
    waiting.delete(stage);
    changing.add(stage);
    // The page that goes may still wait for something. This one does not.
    holds.clear();
    try {
      flushSync(() => all.forEach((c) => c()));
      await complete();
    } finally {
      changing.delete(stage);
    }
  });
  // The next change ends this one early. That is no mistake.
  t.ready.catch(() => {});
  const last = () => {
    if (running.get(stage) !== t) return;
    running.delete(stage);
    delete el.dataset.toPage;
  };
  running.set(stage, t);
  t.finished.then(last, (e) => (last(), console.error(e)));
}

/**
 * While a stage changes, the browser gives its clicks to what is around it, not
 * to the button below the mouse, and they would be lost. So the change ends at
 * once, and the button gets its click.
 */
let astray: Stage | null = null;
function lead(e: MouseEvent) {
  if (!e.isTrusted) return;
  if (e.type === 'pointerdown') {
    astray = null;
    for (const [stage, t] of running) {
      const el = document.querySelector<Stage>(`[data-stage="${stage}"]`);
      const box = el?.getBoundingClientRect();
      if (!el || !box || !(e.target as Node).contains(el)) continue;
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) continue;
      astray = el;
      t.skipTransition();
    }
  }
  if (!astray || !(e.target as Node).contains(astray)) return;
  const real = document.elementFromPoint(e.clientX, e.clientY);
  if (!real || real.contains(astray)) return;
  e.stopPropagation();
  real.dispatchEvent(new (e.constructor as typeof MouseEvent)(e.type, e));
  if (e.type === 'mousedown') real.closest<HTMLElement>('button, a, input, textarea, [tabindex]')?.focus();
}
for (const type of ['pointerdown', 'mousedown', 'click'] as const) window.addEventListener(type, lead, true);

/** Where the app is, as the screen shows it: it follows the address softly. */
export function useSoftLocation(): Location {
  const next = useLocation();
  const [shown, setShown] = useState(next);
  useLayoutEffect(() => {
    if (next === shown) return;
    const show = () => setShown(next);
    if (next.pathname + next.search === shown.pathname + shown.search) show();
    else softly(show, 'page', next.pathname !== shown.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next]);
  return shown;
}

const parts: (() => Promise<unknown>)[] = [];

/** A part of the app in a file of its own. Once that is read, it shows without a gap. */
export function part<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let ready: ComponentType<P> | undefined;
  const read = () => hold(load()).then((c) => (ready = c));
  const Late = lazy(() => read().then((c) => ({ default: c }))) as unknown as ComponentType<P>;
  parts.push(read);
  return function Part(props: P) {
    const [Shown] = useState(() => ready ?? Late);
    return <Shown {...props} />;
  };
}

/** Read all parts, when the app has nothing else to do. */
export const readParts = () => requestIdleCallback(() => parts.forEach((read) => void read().catch(console.error)), { timeout: 3000 });
