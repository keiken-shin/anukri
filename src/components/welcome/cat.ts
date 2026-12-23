import type { AccentSetting } from '@/types';

/**
 * The cat of the first start (T8.23). It is the logo, and it moves.
 *
 * It is one line in five parts: tail, back, ears, face, belly. Every pose has
 * the same five parts, so any pose can flow into any other one. In the logo the
 * tail lies under the cat: that is the book. All poses are in the 32 x 32 box
 * of the logo, look to the right, and stand on y = 26.4.
 */
export interface Pose {
  /** Tail, back, ears, face, belly. Each part starts where the one before ends. */
  line: [string, string, string, string, string];
  /** Near and far front leg, near and far hind leg: hip x, y, paw x, y. */
  legs: [number, number, number, number][];
  /** How much of the legs there is. */
  legSize: number;
}

export const POSES = {
  logo: {
    line: [
      'M27.4 25.9H7.4C4.6 25.9 3.4 23.8 3.6 19.6',
      'M3.6 19.6C4 13 8.6 9.6 14 9.6C16 9.6 17.6 9.9 19 10.6',
      'M19 10.6L19.9 6.3L23.2 9.2H25.2L28.4 6.3L28.7 12',
      'M28.7 12C29.7 16 28.9 20.7 24.8 20.7',
      'M24.8 20.7H10.4',
    ],
    legs: [[20, 21, 20, 21], [18, 21, 18, 21], [8, 21, 8, 21], [10, 21, 10, 21]],
    legSize: 0,
  },
  stand: {
    line: [
      'M-2.6 3.6C-5 7.4 -2.4 12 1.2 13.6C2.8 14.3 4.2 14.2 5.4 13.6',
      'M5.4 13.6C8 12.2 12.6 12.8 16 12.2C18.2 11.8 19.8 10.6 20.8 9',
      'M20.8 9L21.6 4.6L24.9 7.4H26.9L30.1 4.6L30.4 10.2',
      'M30.4 10.2C31.2 13.8 30 17.4 25.8 17.4',
      'M25.8 17.4C24.2 17.6 23.6 18.6 22 19.4C19 20.7 12 20.7 8.4 19.8',
    ],
    legs: [[21.6, 18.4, 21.8, 26.4], [19, 19, 18.8, 26.4], [6.4, 16.6, 6.2, 26.4], [9.4, 18.6, 9.6, 26.4]],
    legSize: 1,
  },
  crouch: {
    line: [
      'M-3 10C-5 13 -2.4 16.6 1 17.6C2.8 18.1 4 17.8 5.2 17',
      'M5.2 17C8 14.8 12.6 16 16 15.8C18.2 15.6 19.8 14.6 20.8 13.2',
      'M20.8 13.2L21.6 8.8L24.9 11.6H26.9L30.1 8.8L30.4 14.4',
      'M30.4 14.4C31.2 18 30 21.6 25.8 21.6',
      'M25.8 21.6C24.2 21.8 23.6 22 22 22.4C19 23.2 12 23.2 8.4 22.8',
    ],
    legs: [[22, 21, 24.4, 26.4], [19.4, 22, 21, 26.4], [6, 19.6, 4.6, 26.4], [9, 21.6, 8.2, 26.4]],
    legSize: 1,
  },
  stretch: {
    line: [
      'M2.4 -.4C-1 2 -1.6 6.6 1.4 9C2.8 10 4.2 10.2 5.4 9.8',
      'M5.4 9.8C9 8.8 13 13.4 16.4 16.4C18.2 17.8 19.8 17 20.8 15.8',
      'M20.8 15.8L21.6 11.4L24.9 14.2H26.9L30.1 11.4L30.4 17',
      'M30.4 17C31.2 20.6 30 24.2 25.8 24.2',
      'M25.8 24.2C22 24.4 16.4 22.4 9 17.6',
    ],
    legs: [[22, 22.6, 32, 26.2], [20, 22, 29.6, 26.4], [6.4, 13, 6.2, 26.4], [9.4, 15.4, 9.8, 26.4]],
    legSize: 1,
  },
  jump: {
    line: [
      'M-8.4 10.6C-6 13.6 -2.6 14.2 1.2 14C2.8 14 4.2 13.8 5.4 13.2',
      'M5.4 13.2C8 11.6 12.6 11 16 10.6C18.2 10.2 19.8 9.2 20.8 7.8',
      'M20.8 7.8L21.6 3.4L24.9 6.2H26.9L30.1 3.4L30.4 9',
      'M30.4 9C31.2 12.6 30 16.2 25.8 16.2',
      'M25.8 16.2C24.2 16.4 23.6 17.4 22 18C19 19 12 19.4 8.4 18.8',
    ],
    legs: [[21.6, 17, 29.6, 21.4], [19.6, 18, 27.2, 23], [6.4, 16, -2, 22.6], [8.6, 17.6, 0.8, 24]],
    legSize: 1,
  },
  sit: {
    line: [
      'M23.4 26.2C18 26.9 12 26.9 8.8 25.7C6.4 24.8 5.6 22.8 5.8 20.4',
      'M5.8 20.4C6.4 15.6 10.2 13.8 12.8 11.2C14.4 9.6 15.2 8.4 15.8 6.8',
      'M15.8 6.8L16.6 2.4L19.9 5.2H21.9L25.1 2.4L25.4 8',
      'M25.4 8C26.2 11.6 25 15 21 15.2',
      'M21 15.2C20.4 17.6 20.6 21.6 21.2 25',
    ],
    legs: [[20.8, 20, 21.2, 25.4], [20.6, 20, 21, 25.4], [9, 25, 9, 25], [10, 25, 10, 25]],
    legSize: 0.3,
  },
} satisfies Record<string, Pose>;
export type PoseName = keyof typeof POSES;

export type Point = [number, number];

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
/** How much of the way is gone after `dt`, for a move that slows down as it arrives. */
const near = (dt: number, speed: number) => 1 - Math.exp(-dt * speed);

/** Numbers that look random and are the same each time, so the ink does not swim. */
export const SPECKS = Array.from({ length: 512 }, (_, i) => {
  const x = Math.sin(i * 127.1 + 3.7) * 43758.5453;
  return x - Math.floor(x);
});
export function noise(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return SPECKS[i & 511] * (1 - u) + SPECKS[(i + 1) & 511] * u;
}

/** Points on each part of the line. */
const PARTS = [26, 20, 24, 14, 22];
const POINTS = PARTS.reduce((a, b) => a + b);
const EARS = PARTS[0] + PARTS[1];
/** The eyes, seen from the start of the first ear. */
const EYES: Point[] = [[2.2, 4.3], [6.1, 4.9]];
/** The line folds into the eyes at this place of it. */
const FOLD = 0.58;

/** Points along an SVG path, all the same distance apart. */
export function pointsOn(d: string, count: number): Point[] {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  const length = path.getTotalLength();
  return Array.from({ length: count }, (_, i) => {
    const p = path.getPointAtLength((length * i) / (count - 1));
    return [p.x, p.y];
  });
}

/** From the place in the film to the place on the screen, and how close the camera is. */
export interface View {
  at: (x: number, y: number) => Point;
  zoom: number;
}
export interface Ink {
  ink: string;
  paper: string;
  /** Uneven pigment, laid over the lines. */
  wash: CanvasImageSource;
  washAlpha: number;
}
/** Where the small logo is on the screen: the left edge and the middle of its eyes, and the size of one unit of the 32 x 32 box. */
export interface Mark {
  x: number;
  y: number;
  unit: number;
}

export class Cat {
  /** Where its paws are, in the film. */
  x = 0;
  y = 0;
  /** Pixels for one unit of the logo box. */
  size = 4;
  /** 1 looks right, -1 looks left. */
  dir = 1;
  pose: PoseName = 'logo';
  /** How fast it changes its pose. */
  speed = 13;
  /** The part of the line that is drawn, for a line that is being written or folds up. */
  from = 0;
  to = 1;
  /** 0 is the cat, 1 is only the eyes, as the small logo. */
  folded = 0;
  mark: Mark | null = null;
  /** The open and the sleeping eye, 1 is open. */
  open = [1, 0];
  eyes = 1;
  happy = 0;
  purring = false;
  look: Point = [0, 0];
  breath = 1;
  tilt = 0;
  squash = 0;
  /** How much the legs move, and 0 for a walk to 1 for a run. */
  stride = 0;
  run = 0;
  alpha = 1;
  /** Where the two eyes were drawn last. */
  eyesAt: Point[] | null = null;

  private poses: Record<PoseName, Point[]>;
  private line: Point[];
  private legs: number[][];
  private legSize = 0;
  private facing = 1;
  private lids = [1, 0];
  private smile = 0;
  private gaze: Point = [0, 0];
  private steps = 0;
  private blinkFor = 0;
  private nextBlink = 3;

  constructor() {
    this.poses = Object.fromEntries(
      Object.entries(POSES).map(([name, p]) => [name, p.line.flatMap((d, i) => pointsOn(d, PARTS[i]))]),
    ) as Record<PoseName, Point[]>;
    this.line = this.poses.logo.map((p) => [...p]);
    this.legs = POSES.logo.legs.map((l) => [...l]);
  }

  /** Be in a pose at once. */
  snap(pose: PoseName) {
    this.pose = pose;
    this.line = this.poses[pose].map((p) => [...p]);
    this.legs = POSES[pose].legs.map((l) => [...l]);
    this.legSize = POSES[pose].legSize;
    this.facing = this.dir;
    this.lids = [...this.open];
  }

  /** Fold the line into the eyes: 0 is the whole cat, 1 only the eyes. */
  fold(p: number) {
    this.folded = p;
    this.from = FOLD * p;
    this.to = mix(1, FOLD, p);
  }

  blink(seconds = 0.16) {
    this.blinkFor = seconds;
  }

  /** The legs follow the way it went, so the paws do not slide. */
  walk(distance: number) {
    this.steps += Math.abs(distance) / this.size / mix(13, 27, this.run);
  }

  step(dt: number) {
    const goal = POSES[this.pose];
    const f = near(dt, this.speed);
    this.poses[this.pose].forEach((p, i) => {
      this.line[i][0] += (p[0] - this.line[i][0]) * f;
      this.line[i][1] += (p[1] - this.line[i][1]) * f;
    });
    this.legs.forEach((leg, i) => leg.forEach((v, j) => (leg[j] = v + (goal.legs[i][j] - v) * f)));
    this.legSize += (goal.legSize - this.legSize) * f;
    this.facing += (this.dir - this.facing) * near(dt, 22);

    this.nextBlink -= dt;
    if (this.nextBlink < 0) {
      this.nextBlink = 2.4 + Math.random() * 3.6;
      this.blink();
    }
    this.blinkFor = Math.max(0, this.blinkFor - dt);
    const quick = near(dt, 22);
    for (let i = 0; i < 2; i++) {
      this.lids[i] += ((this.blinkFor ? 0 : this.open[i]) - this.lids[i]) * quick;
      this.gaze[i] += (this.look[i] - this.gaze[i]) * near(dt, 9);
    }
    this.smile += (this.happy - this.smile) * quick;
  }

  /** The place in the film of a point of the drawing. */
  place(u: number, v: number): Point {
    const tall = 1 + this.squash;
    const x = ((u - 16) * this.size * (this.facing || 0.01)) / Math.sqrt(tall);
    const middle = -9 * this.size;
    const y = (v - 26.4) * this.size * tall - middle;
    const c = Math.cos(this.tilt);
    const s = Math.sin(this.tilt);
    return [this.x + x * c - y * s, this.y + middle + x * s + y * c];
  }

  /** Where the line ends that is being written. */
  tip(t: number): Point {
    const line = this.shape(t);
    const f = this.to * (POINTS - 1);
    const i = Math.min(POINTS - 2, Math.floor(f));
    return this.place(mix(line[i][0], line[i + 1][0], f - i), mix(line[i][1], line[i + 1][1], f - i));
  }

  /** The line as it is now: the pose, and the breath, the tail and the steps on top. */
  private shape(t: number): Point[] {
    const phase = this.steps * Math.PI * 2;
    const rests = this.legSize < 0.6;
    const breath = rests ? Math.sin(t * 1.9) * 0.32 * this.breath : 0;
    const shiver = this.purring ? Math.sin(t * 95) * 0.12 : 0;
    return this.line.map(([px, py], i) => {
      let x = px + shiver;
      let y = py;
      if (i < PARTS[0]) {
        const tip = 1 - i / PARTS[0];
        x += Math.sin(t * 2.3 + tip * 2.2) * tip * tip * 1.5 * this.legSize;
        y += Math.cos(t * 1.7 + tip * 2) * tip * tip * 0.8 * this.legSize;
      } else if (i < EARS + PARTS[2] + PARTS[3]) {
        y -= breath * (i < EARS ? Math.sin(((i - PARTS[0]) / PARTS[1]) * Math.PI) : 0.35);
      }
      if (this.pose !== 'jump')
        y += this.stride * (-Math.abs(Math.sin(phase)) * (1 - this.run) * 0.7 + Math.sin(phase + x * 0.13) * this.run * 1.7);
      return [x, y];
    });
  }

  /** Hip, knee and paw of a leg. */
  private leg(i: number): Point[] {
    const [hx, hy, px, py] = this.legs[i];
    const beat = [mix(0, 0.02, this.run), mix(0.5, 0.12, this.run), mix(0.75, 0.5, this.run), mix(0.25, 0.6, this.run)][i];
    const p = (this.steps + beat) * Math.PI * 2;
    const moves = this.pose === 'jump' ? 0 : this.stride;
    const x = px + Math.cos(p) * mix(3, 6.4, this.run) * moves;
    const y = py - Math.max(0, -Math.sin(p)) * mix(2.4, 4.4, this.run) * moves;
    return [[hx, hy], [(hx + x) / 2 + (i > 1 ? -1.1 : 0.5), (hy + y) / 2], [x, y]];
  }

  /** `sheet` is a canvas of the same size, only to mix the ink on. */
  draw(c: CanvasRenderingContext2D, sheet: HTMLCanvasElement, t: number, view: View, col: Ink) {
    const line = this.shape(t);
    const u = view.zoom * this.size;
    const at = (x: number, y: number) => view.at(...this.place(x, y));
    // A hand never draws the same line twice: seven times a second it is a little different.
    const hand = Math.floor(t * 7) * 17;
    const q = line.map(([x, y], i) => at(x + (noise(i * 0.7 + hand) - 0.5) * 0.13, y + (noise(i * 0.7 + 90 + hand) - 0.5) * 0.13));
    const whole = clamp((this.to - this.from - 0.75) * 4);
    const hasLegs = this.legSize > 0.05;
    const leg = (g: CanvasRenderingContext2D, i: number, width: number) => {
      const [hip, knee, paw] = this.leg(i).map(([x, y]) => at(x, y));
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(...hip);
      g.quadraticCurveTo(...knee, ...paw);
      g.stroke();
    };

    c.save();
    c.lineCap = c.lineJoin = 'round';
    // Bare paper under the cat, as if it was masked before the painting.
    if (whole > 0) {
      c.globalAlpha = whole * this.alpha;
      c.strokeStyle = c.fillStyle = col.paper;
      if (hasLegs) for (let i = 0; i < 4; i++) leg(c, i, 5 * u * this.legSize);
      c.beginPath();
      q.slice(PARTS[0] - 1).forEach((p) => c.lineTo(...p));
      c.closePath();
      c.fill();
      c.lineWidth = 5 * u;
      c.beginPath();
      q.forEach((p) => c.lineTo(...p));
      c.stroke();
    }

    const b = cleanSheet(sheet, c, col.ink);
    if (hasLegs && whole > 0.5) {
      b.globalAlpha = 0.62;
      leg(b, 1, 2.3 * u * this.legSize);
      leg(b, 3, 2.3 * u * this.legSize);
      b.globalAlpha = 1;
    }
    this.drawLine(b, q, u);
    if (hasLegs && whole > 0.5) {
      leg(b, 0, 2.5 * u * this.legSize);
      leg(b, 2, 2.6 * u * this.legSize);
    }
    this.drawEyes(b, line, at, u, t);
    if (u > 1.6) {
      const [x, y] = view.at(this.x, this.y - 13 * this.size);
      settle(b, col, x - 22 * u, y - 22 * u, 44 * u, 44 * u, 1);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = this.alpha;
    c.drawImage(sheet, 0, 0);
    c.restore();
  }

  /** The line, thin at its two ends, and as thick as the hand presses. */
  private drawLine(b: CanvasRenderingContext2D, q: Point[], u: number) {
    const first = this.from * (POINTS - 1);
    const last = this.to * (POINTS - 1);
    if (last - first <= 0.5) return;
    // Up close one piece must not end in a step.
    const pieces = Math.ceil(u / 5);
    for (let i = Math.floor(first); i < last && i + 1 < POINTS; i++) {
      const a = Math.max(i, first);
      const z = Math.min(i + 1, last);
      const on = (p: number): Point => [mix(q[i][0], q[i + 1][0], p - i), mix(q[i][1], q[i + 1][1], p - i)];
      for (let j = 0; j < pieces; j++) {
        const s = mix(a, z, j / pieces);
        const e = mix(a, z, (j + 1) / pieces);
        const end = clamp(Math.min(s - first, last - s) / 5);
        b.lineWidth = 2.5 * u * mix(0.72, 1, end) * (0.84 + noise(s * 0.21 + 4) * 0.24 + noise(s * 1.3 + 60) * 0.07);
        b.beginPath();
        b.moveTo(...on(s));
        b.lineTo(...on(e));
        b.stroke();
      }
    }
  }

  /** Two marks of the brush in the face, or the small logo. */
  private drawEyes(b: CanvasRenderingContext2D, line: Point[], at: (x: number, y: number) => Point, u: number, t: number) {
    const [hx, hy] = line[EARS];
    this.eyesAt = EYES.map(([x, y]) => at(hx + x + this.gaze[0] * this.facing * 0.75, hy + y + this.gaze[1] * 0.6));
    if (!this.eyes) return;
    this.eyesAt.forEach(([ex, ey], i) => {
      let [x, y, round, wide, thick, deep] = [ex, ey, 1.6 * u, 1.22 * u, 0.95 * u, 1.25 * u];
      if (this.mark && this.folded > 0) {
        const { x: mx, y: my, unit } = this.mark;
        const f = this.folded;
        x = mix(x, mx + (i ? 16.4 : 4.3) * unit + this.gaze[0] * 2.2 * unit, f) + (this.purring ? Math.sin(t * 95) * 0.5 : 0);
        y = mix(y, my + (i ? -0.4 : 0) * unit + this.gaze[1] * 1.8 * unit, f);
        round = mix(round, 4.3 * unit, f);
        wide = mix(wide, 3.75 * unit, f);
        thick = mix(thick, 4 * unit, f);
        deep = mix(deep, 3.9 * unit, f);
      }
      const lid = clamp(this.lids[i] * (1 - this.smile) * this.eyes);
      b.save();
      b.translate(x, y);
      b.rotate(this.tilt);
      b.beginPath();
      if (lid > 0.34) {
        b.ellipse(0, 0, round * 0.92, round * 1.08 * lid, -0.18 * (1 - this.folded), 0, 7);
        b.fill();
      } else {
        // Asleep it curves down, happy it curves up.
        const curve = mix(deep, -deep * 1.1, this.smile);
        b.lineWidth = thick;
        b.moveTo(-wide, -curve * 0.3);
        b.quadraticCurveTo(0, curve * 0.95, wide, -curve * 0.3);
        b.stroke();
      }
      b.restore();
    });
  }
}

/** An empty sheet to mix ink on, with the same view as `c`. */
export function cleanSheet(sheet: HTMLCanvasElement, c: CanvasRenderingContext2D, ink: string): CanvasRenderingContext2D {
  const b = sheet.getContext('2d')!;
  b.setTransform(1, 0, 0, 1, 0, 0);
  b.globalCompositeOperation = 'source-over';
  b.globalAlpha = 1;
  b.clearRect(0, 0, sheet.width, sheet.height);
  b.setTransform(c.getTransform());
  b.lineCap = b.lineJoin = 'round';
  b.strokeStyle = b.fillStyle = ink;
  return b;
}

/** Pigment settles unevenly, and only inside the lines. */
export function settle(b: CanvasRenderingContext2D, col: Ink, x: number, y: number, w: number, h: number, strength: number) {
  b.globalCompositeOperation = 'source-atop';
  b.globalAlpha = col.washAlpha * strength;
  b.drawImage(col.wash, x, y, w, h);
  b.globalAlpha = 1;
}

/** The ink of the cat, for each accent. */
export const INKS: Record<AccentSetting, { day: string; night: string; tint?: string }> = {
  neel: { day: '#23276f', night: '#dfe0f7' },
  peacock: { day: '#174c53', night: '#d5eceb', tint: '#1e6a72' },
  graphite: { day: '#26292f', night: '#eceae5', tint: '#3c4049' },
};

/** Clouds of light and dark pigment, to lay over the ink. */
export function makeWash(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 320;
  const x = c.getContext('2d')!;
  for (let i = 0; i < 150; i++) {
    const [cx, cy, r] = [SPECKS[i] * 320, SPECKS[i + 150] * 320, 14 + SPECKS[i + 290] * 46];
    const g = x.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    const color = i % 2 ? '190,196,255' : '6,8,46';
    g.addColorStop(0, `rgba(${color},.3)`);
    g.addColorStop(0.85, `rgba(${color},.2)`);
    g.addColorStop(1, `rgba(${color},0)`);
    x.fillStyle = g;
    x.beginPath();
    x.arc(cx, cy, r, 0, 7);
    x.fill();
  }
  return c;
}

export interface Puff {
  x: number;
  y: number;
  r: number;
  sway: number;
  life: number;
  sleep?: boolean;
}

/** Hearts when it purrs, and a z when it sleeps. The ones that are gone leave the list. */
export function drawPuffs(c: CanvasRenderingContext2D, puffs: Puff[], dt: number, ink: string) {
  for (let i = puffs.length; i--; ) if ((puffs[i].life -= dt / 1.7) <= 0) puffs.splice(i, 1);
  for (const p of puffs) {
    const up = 1 - p.life;
    c.save();
    c.globalAlpha = Math.min(1, p.life * 1.6);
    c.fillStyle = c.strokeStyle = ink;
    c.translate(p.x + Math.sin(up * 5 + p.sway) * 7, p.y - up * 44);
    c.scale(p.r, p.r);
    c.beginPath();
    if (p.sleep) {
      c.lineWidth = 1.7;
      c.lineCap = c.lineJoin = 'round';
      c.moveTo(-3, -3);
      c.lineTo(3, -3);
      c.lineTo(-3, 3);
      c.lineTo(3, 3);
      c.stroke();
    } else {
      c.rotate(Math.sin(p.sway) * 0.3);
      c.moveTo(0, 3.6);
      c.bezierCurveTo(-7, -1.6, -2.6, -6, 0, -2.2);
      c.bezierCurveTo(2.6, -6, 7, -1.6, 0, 3.6);
      c.fill();
    }
    c.restore();
  }
}
