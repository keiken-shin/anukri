import { useEffect, useRef } from 'react';
import { Cat, clamp, drawPuffs, INKS, makeWash, type Ink, type Point, type Puff, type View } from '@/components/welcome/cat';
import { useSettingsStore } from '@/stores/settingsStore';

/** Pixels for one unit of the 32 x 32 drawing. */
const SIZE = 2.1;
/** Room above the box, also for a jump. */
const TALL = 96;
/** The line is 2.5 units thick, so its lower edge rests on the box. */
const GROUND = TALL - 1.3 * SIZE;
/** From the end of the box to the middle of the cat. */
const SIDE = 58;

/**
 * The cat of the logo, on the edge of the message box (T8.26). It is the one
 * from the first start. It looks at what you write or point at, lies down when
 * nothing happens, purrs when you click it, and runs to the other end of the
 * box when you double-click it. In an incognito chat it sleeps.
 */
export function BoxCat({ asleep, typed }: { asleep: boolean; /** How much is written in the box. */ typed: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const now = useRef({ asleep, typed });
  now.current = { asleep, typed };
  const act = useRef({ purr: () => {}, run: () => {} });

  useEffect(() => {
    const el = canvas.current!;
    const c = el.getContext('2d')!;
    const sheet = document.createElement('canvas');
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.documentElement;
    const col: Ink = { ink: '', paper: '', wash: makeWash(), washAlpha: 0 };
    const view: View = { zoom: 1, at: (x, y) => [x, y + GROUND] };
    const cat = new Cat();
    cat.size = SIZE;
    cat.dir = -1;
    cat.open = now.current.asleep ? [0, 0] : [1, 1];
    cat.snap(now.current.asleep ? 'logo' : 'sit');

    let [wide, dpr, frame, last, t] = [0, 1, 0, 0, 0];
    let look = '';
    let right = true;
    let running = false;
    let purrUntil = 0;
    let puffAt = 0;
    let quietSince = 0;
    let written = { length: now.current.typed, at: -9 };
    let pointer: Point | null = null;
    const puffs: Puff[] = [];
    const goal = () => (right ? wide - SIDE : SIDE);

    act.current = {
      purr: () => {
        purrUntil = t + 1.7;
        quietSince = t;
      },
      run: () => {
        if (now.current.asleep) return;
        right = !right;
        running = true;
        purrUntil = 0;
        quietSince = t;
      },
    };

    const measure = () => {
      wide = el.clientWidth;
      dpr = devicePixelRatio;
      el.width = sheet.width = Math.round(wide * dpr);
      el.height = sheet.height = Math.round(TALL * dpr);
      if (running) return;
      // What it breathes out goes along with it.
      for (const p of puffs) p.x += goal() - cat.x;
      cat.x = goal();
    };
    const size = new ResizeObserver(measure);
    size.observe(el);
    measure();

    const live = (dt: number) => {
      const { asleep, typed } = now.current;
      if (typed !== written.length) {
        written = { length: typed, at: t };
        quietSince = t;
      }
      if (asleep) running = false;
      const way = goal() - cat.x;
      if (running) {
        const step = Math.min(430 * dt, Math.abs(way));
        cat.pose = 'stand';
        cat.dir = Math.sign(way) || cat.dir;
        cat.stride = 1;
        cat.run = 0.7;
        cat.walk(step);
        cat.x += step * Math.sign(way);
        running = Math.abs(way) > 1;
        // With less motion it is simply there.
        if (still) [cat.x, running] = [goal(), false];
      } else {
        cat.x = goal();
        cat.stride = 0;
        cat.dir = right ? -1 : 1;
        const rests = asleep || t - quietSince > 25;
        cat.pose = rests ? 'logo' : 'sit';
        cat.open = asleep ? [0, 0] : rests ? [1, 0] : [1, 1];
      }

      const purrs = t < purrUntil;
      cat.purring = purrs && !still;
      cat.happy = purrs ? 1 : 0;
      puffAt -= dt;
      const eye = cat.eyesAt?.[1];
      if (eye && puffAt < 0 && !still && (purrs || asleep)) {
        puffAt = purrs ? 0.34 : 2.6;
        puffs.push({ x: eye[0] + (purrs ? Math.random() * 14 - 4 : -10), y: eye[1] - 14, r: 0.8 + Math.random() * 0.5, sway: Math.random() * 6, life: 1, sleep: !purrs });
      }

      let [x, y] = [0, 0];
      if (eye && t - written.at < 1.4) [x, y] = [Math.min(typed * 7, wide * 0.7) - eye[0], 60];
      else if (eye && pointer) {
        const box = el.getBoundingClientRect();
        [x, y] = [pointer[0] - box.left - eye[0], pointer[1] - box.top - eye[1]];
      }
      const far = Math.hypot(x, y) || 1;
      const much = Math.min(1, far / 110) / far;
      cat.look = [x * much, y * much];
    };

    const draw = (ms: number) => {
      frame = requestAnimationFrame(draw);
      // Thirty times a second is enough for a cat that sits, and leaves the rest to the model.
      if (ms - last < (still ? 200 : 30)) return;
      const dt = Math.min(0.05, (ms - last) / 1000);
      last = ms;
      t += dt;
      const { accent } = useSettingsStore.getState().settings;
      const night = root.classList.contains('dark');
      if (look !== `${root.className} ${accent}`) {
        look = `${root.className} ${accent}`;
        // The element has the color of the sheet it sits on.
        col.paper = getComputedStyle(el).color;
        col.ink = INKS[accent][night ? 'night' : 'day'];
        col.washAlpha = night ? 0.12 : 0.4;
      }
      live(dt);
      cat.step(still ? 1 : dt);
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, wide, TALL);
      cat.draw(c, sheet, still ? 0 : t, view, col);
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawPuffs(c, puffs, dt, col.ink);
      if (button.current) button.current.style.transform = `translateX(${clamp(cat.x - 15 * SIZE, 0, wide)}px)`;
    };
    frame = requestAnimationFrame(draw);

    const moved = (e: PointerEvent) => {
      pointer = [e.clientX, e.clientY];
      quietSince = t;
    };
    window.addEventListener('pointermove', moved);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      window.removeEventListener('pointermove', moved);
    };
  }, []);

  return (
    // Only for fun: a screen reader and the Tab key go straight to the box.
    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-full" style={{ height: TALL }}>
      <canvas ref={canvas} className="size-full text-card" />
      <button
        ref={button}
        type="button"
        tabIndex={-1}
        data-cat
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => act.current.purr()}
        onDoubleClick={() => act.current.run()}
        className="pointer-events-auto absolute bottom-0 left-0 cursor-pointer"
        style={{ width: 30 * SIZE, height: 25 * SIZE }}
      />
    </div>
  );
}
