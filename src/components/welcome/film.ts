/**
 * The film of the first start (T8.23).
 *
 * The cat is the brush. It runs from page to page, the camera follows, and
 * each page adds one more piece to a landscape. The pages themselves are React
 * (Welcome.tsx): the film only moves them, and stands the cat on their titles.
 *
 * Places are in pixels. x grows to the right, page n is at `n * step`, and
 * y = 0 is the ground, so what is above it is negative.
 */
import { NAME_DOT, NAME_LINES, NAME_STROKE } from '@/components/brand/AnukriName';
import type { AccentSetting } from '@/types';
import { Cat, clamp, cleanSheet, mix, noise, pointsOn, settle, SPECKS, type Ink, type Mark, type Point, type View } from './cat';
import ground from './art/ground.webp';
import ground2 from './art/ground2.webp';
import hills from './art/hills.webp';
import home from './art/home.webp';
import shore from './art/shore.webp';
import sky from './art/sky.webp';
import sun from './art/sun.webp';

const ART = { ground, ground2, hills, home, shore, sky, sun };
type Art = keyof typeof ART;

/** What each page adds to the landscape. The ground is there from the opening on. */
const ADDS = ['sky', 'hills', 'shore', 'home', 'sun'] as const;
type Added = (typeof ADDS)[number];
export const PAGES = ADDS.length;
const LAST = PAGES - 1;

export interface FilmHost {
  painting: HTMLCanvasElement;
  actor: HTMLCanvasElement;
  /** Lies over the cat, so it can be clicked, stroked, and reached with the keyboard. */
  cat: HTMLButtonElement;
  hint: HTMLElement;
  /** Puts a page on the screen and gives its element. */
  mount: (page: number) => HTMLElement;
  unmount: (page: HTMLElement) => void;
  /** The black bars above and below, as in a cinema. */
  bars: (height: string) => void;
  /** The opening is over, and page 1 is there. */
  opened: () => void;
}

type Ease = (p: number) => number;
const ease = {
  even: (p) => p,
  start: (p) => p * p,
  end: (p) => 1 - (1 - p) ** 3,
  lateEnd: (p) => 1 - (1 - p) ** 5,
  soft: (p) => Math.sin((p * Math.PI) / 2),
  both: (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2),
} satisfies Record<string, Ease>;

interface Move {
  at: number;
  seconds: number;
  each: (p: number) => void;
  ease: Ease;
  done: () => void;
  /** The scene it belongs to, or null for one that no scene stops, like the light. */
  scene: number | null;
}

/** Thrown into a scene that was replaced by another one. */
const CUT = Symbol('cut');

const INKS: Record<AccentSetting, { day: string; night: string; tint?: string }> = {
  neel: { day: '#23276f', night: '#dfe0f7' },
  peacock: { day: '#174c53', night: '#d5eceb', tint: '#1e6a72' },
  graphite: { day: '#26292f', night: '#eceae5', tint: '#3c4049' },
};
const PAPER = { day: '#f8f4ea', night: '#12141c' };
/** By night the colors are quieter, and the sun is a moon. */
const NIGHT: Record<Art, string> = {
  ground: 'brightness(1.3) saturate(.62)',
  ground2: 'brightness(1.6) saturate(.62)',
  sky: 'brightness(1.15)',
  hills: 'brightness(.8) saturate(.55)',
  shore: 'brightness(.8) saturate(.5)',
  home: 'brightness(.7)',
  sun: 'grayscale(.86) brightness(1.75)',
};

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const blend = (a: string, b: string, t: number) => {
  const z = channels(b);
  return `rgb(${channels(a).map((v, i) => Math.round(mix(v, z[i], t)))})`;
};

/** Clouds of light and dark pigment, to lay over the ink. */
function makeWash(): HTMLCanvasElement {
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

export class Film {
  private host: FilmHost;
  private still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private gone = new AbortController();
  private cat = new Cat();
  private sheet = document.createElement('canvas');
  private under: CanvasRenderingContext2D;
  private over: CanvasRenderingContext2D;
  private pictures = {} as Record<Art, HTMLImageElement>;
  private tones = new Map<string, HTMLCanvasElement>();

  // The window
  private w = 0;
  private h = 0;
  private dpr = 1;
  private ground = 0;
  /** From one page to the next. */
  private stepWide = 0;
  /** The size of the cat on the ground. */
  private big = 4;

  // Time. Every move runs on the clock of the film, so it can be faster or cut.
  private t = 0;
  private last = 0;
  private rate = 1;
  private scene = 0;
  private moves: Move[] = [];

  // What is on the screen
  private camera = { x: 0, y: 0, zoom: 1 };
  private view: View;
  private page: HTMLElement | null = null;
  private pageN = 0;
  private title = { left: 0, top: 0, right: 0 };
  private painted = -1e9;
  private added: Record<Added, number> = { sky: 0, hills: 0, shore: 0, home: 0, sun: 0 };
  private name = { written: 0, alpha: 0 };
  private nameLines: { points: Point[]; from: number; length: number }[] = [];
  private nameLength = 0;
  private drops: { x: number; y: number; vx: number; vy: number; r: number; life: number }[] = [];
  private prints: { x: number; y: number; dir: number; life: number }[] = [];
  private puffs: { x: number; y: number; r: number; sway: number; life: number; sleep?: boolean }[] = [];

  // Colors
  private night = 0;
  private accent: AccentSetting = 'neel';
  private col: Ink = { ink: '', paper: '', wash: makeWash(), washAlpha: 0.5 };

  // What the cat is doing
  private busy = true;
  /** It is the eyes above the title. */
  private onTitle = false;
  /** It is on the ground, and follows the pointer. */
  private free = false;
  private wanted: number | null = null;
  private landing: Mark | null = null;
  private pace = 0;
  private sat = 0;
  private walked = 0;
  private rested = 0;
  private nextPounce = 0;
  private hintAt = Infinity;
  private purrUntil = 0;
  private nextHeart = 0;
  private stroked = { way: 0, at: 0 };

  // The person
  private pointer = { x: 0, y: 0, here: false, speed: 0, at: 0, movedAt: 0 };
  private typed = { at: -9, length: 0 };

  constructor(host: FilmHost) {
    this.host = host;
    this.under = host.painting.getContext('2d')!;
    this.over = host.actor.getContext('2d')!;
    this.view = {
      zoom: 1,
      at: (x, y) => [this.w / 2 + (x - this.camera.x - this.w / 2) * this.camera.zoom, this.ground + (y - this.camera.y) * this.camera.zoom],
    };
    this.layOutName();
    this.resize();
    this.listen();
  }

  /** Load the paintings and begin. */
  async start() {
    await Promise.all(
      (Object.keys(ART) as Art[]).map(async (k) => {
        const i = new Image();
        i.src = ART[k];
        await i.decode();
        this.pictures[k] = i;
      }),
    );
    if (this.gone.signal.aborted) return;
    requestAnimationFrame(this.frame);
    if (this.still) this.skipOpening();
    else this.play(() => this.opening());
  }

  destroy() {
    this.gone.abort();
    this.scene++;
    this.moves = [];
  }

  /** The light and the ink that were chosen. The first call has no fade. */
  setLook(night: boolean, accent: AccentSetting) {
    this.accent = accent;
    const from = this.night;
    const to = night ? 1 : 0;
    if (this.last === 0) this.night = to;
    else if (from !== to) this.add(1.1, (p) => (this.night = mix(from, to, p)), ease.both, null);
  }

  /** The cat looks at what is written. */
  wrote(length: number) {
    this.typed = { at: this.t, length };
  }

  /** Read again where the title stands: the page has changed. */
  measure() {
    const h = this.page?.querySelector<HTMLElement>('h1');
    if (!h || !this.page) return;
    // Without the moves of the camera, so not from the place on the screen.
    let [left, top] = [0, 0];
    for (let e: HTMLElement | null = h; e; e = e.offsetParent as HTMLElement | null) {
      left += e.offsetLeft;
      top += e.offsetTop;
      if (e === this.page) break;
    }
    this.title = { left, top, right: this.page.offsetLeft + this.page.offsetWidth };
  }

  // ------------------------------------------------------------------ time

  private add(seconds: number, each: (p: number) => void, e: Ease, scene: number | null): Promise<void> {
    return new Promise((done) => this.moves.push({ at: 0, seconds, each, ease: e, done, scene }));
  }
  /** Move something, and go on when it is there. A scene that was cut ends here. */
  private async move(seconds: number, each: (p: number) => void, e: Ease = ease.both) {
    const mine = this.scene;
    await this.add(seconds, each, e, mine);
    if (mine !== this.scene) throw CUT;
  }
  private wait(seconds: number) {
    return this.move(seconds, () => {});
  }
  /** Move something beside what the scene does. */
  private also(seconds: number, each: (p: number) => void, e: Ease = ease.both) {
    this.move(seconds, each, e).catch(() => {});
  }
  private later(seconds: number, then: () => void) {
    this.wait(seconds).then(then, () => {});
  }
  /** Start a scene. The one that runs is cut. */
  private play(scene: () => Promise<void>): Promise<void> {
    this.scene++;
    this.moves = this.moves.filter((m) => m.scene === null);
    return scene().catch((e) => {
      if (e !== CUT) throw e;
    });
  }

  // ---------------------------------------------------------------- scenes

  private async opening() {
    const { cat, camera } = this;
    this.host.bars('12vh');
    cat.size = Math.min(this.w * 0.62, this.h * 0.5) / 32;
    cat.x = this.w / 2;
    cat.y = this.h * 0.44 + 9.6 * cat.size - this.ground;
    cat.open = [0, 0];
    cat.snap('logo');
    cat.from = cat.to = cat.eyes = cat.breath = 0;

    // Very close to the paper: one line. Then the camera steps back, and you see what the line is.
    const middle: Point = [this.w / 2, this.h * 0.5 - this.ground];
    this.focus(cat.tip(this.t), 4.2);
    await this.wait(0.45);
    await this.move(
      3.1,
      (p) => {
        cat.to = p < 0.42 ? ease.start(p / 0.42) * 0.25 + p * 0.02 : mix(0.2584, 1, ease.soft((p - 0.42) / 0.58));
        const back = ease.both(clamp((p - 0.2) / 0.74));
        const tip = cat.tip(this.t);
        this.focus([mix(tip[0], middle[0], back), mix(tip[1], middle[1], back)], Math.exp(mix(Math.log(4.2), 0, back)));
      },
      ease.even,
    );
    Object.assign(camera, { x: 0, y: 0, zoom: 1 });

    // It sleeps, the brush writes the name, and one eye opens.
    cat.breath = 1;
    await this.move(0.35, (p) => (cat.eyes = p));
    this.name.alpha = 1;
    await this.move(1.25, (p) => (this.name.written = p), ease.even);
    await this.wait(0.35);
    cat.open = [1, 0];
    await this.wait(1.15);
    cat.open = [1, 1];
    this.also(0.4, (p) => (this.name.alpha = 1 - p));
    await this.wait(0.3);
    cat.speed = 7;
    cat.pose = 'stretch';
    await this.wait(0.62);
    cat.pose = 'stand';
    await this.wait(0.26);
    cat.speed = 13;
    this.host.bars('0vh');

    // Down to the paper. Where it runs, there is ground.
    const page = this.show(0);
    const left = this.w * 0.13;
    await this.jump(() => [left, 0], 0.62, this.h * 0.06, this.big);
    this.splash(cat.x, 0, 8, 0.8);
    cat.dir = 1;
    cat.pose = 'stand';
    this.also(0.5, (p) => this.paintTo(left + 20 + p * 70));
    await this.wait(0.14);
    page.classList.remove('wait');
    this.host.opened();
    this.also(2.6, (p) => (this.added.sky = p));
    await this.runTo(this.w * 0.8, 1.15, ease.both, () => this.paintTo(cat.x - 6 * this.big));
    const from = this.painted;
    this.also(0.9, (p) => this.paintTo(mix(from, this.w * 1.35, p)), ease.end);
    this.busy = false;
    this.focusPage();
    await this.wait(0.12);
    if (!this.free) await this.toTitle();
  }

  /** Straight to page 1. */
  skipOpening() {
    void this.play(async () => {
      this.host.bars('0vh');
      Object.assign(this.camera, { x: 0, y: 0, zoom: 1 });
      this.name = { written: 0, alpha: 0 };
      this.drops = [];
      if (!this.page) this.show(0);
      this.page!.classList.remove('wait');
      this.painted = this.w * 1.35;
      this.added.sky = 1;
      this.sitOnTitle();
      this.busy = false;
      this.host.opened();
      this.focusPage();
    });
  }

  private sitOnTitle() {
    const { cat } = this;
    cat.dir = cat.breath = cat.eyes = cat.alpha = 1;
    cat.open = [1, 0];
    cat.snap('logo');
    cat.stride = cat.tilt = cat.squash = 0;
    cat.speed = 13;
    cat.size = 2.2;
    [cat.x, cat.y] = this.perch();
    cat.fold(1);
    this.onTitle = true;
    this.hintAt = this.t + 2.2;
  }

  /** To another page: the cat runs, the camera follows, and something new appears. */
  go(n: number) {
    if (n < 0 || n > LAST || n === this.pageN) return;
    if (this.busy) {
      // Someone in a hurry: end this scene fast, then go on.
      this.wanted = n;
      this.rate = 3;
      return;
    }
    void this.play(() => this.turnTo(n));
  }

  private async turnTo(n: number) {
    const { cat, camera } = this;
    this.busy = true;
    const wasFree = this.free;
    this.free = false;
    const old = this.page!;
    const [from, to] = [camera.x, n * this.stepWide];
    const forward = n > this.pageN;
    this.leave(old);
    cat.happy = cat.tilt = cat.squash = 0;
    cat.purring = false;
    if (cat.folded > 0) await this.unfold();
    if (cat.y < -4) {
      const beside = Math.min(170, this.w * 0.16);
      await this.jump(() => [from + this.title.left + beside, 0], 0.4, 40, this.big);
      this.splash(cat.x, 0, 8, 0.8);
    }
    cat.size = this.big;
    cat.y = 0;

    const page = this.show(n);
    this.host.bars(n === LAST ? 'max(44px, 6vh)' : '0vh');
    const start = cat.x;
    const end = to + (n === LAST ? this.beside() : forward ? this.title.left - 26 : this.title.left + 150);
    const paintedFrom = this.painted;
    const paintedTo = Math.max(paintedFrom, to + this.w * 1.35);
    const adds = ADDS[n];
    if (!this.added[adds]) {
      const slow = adds === 'sun';
      this.later(0.4, () => this.also(slow ? 3.4 : 1.7, (p) => (this.added[adds] = Math.max(this.added[adds], p)), slow ? ease.even : ease.both));
    }
    this.later(0.62, () => page.classList.remove('wait'));
    cat.dir = forward ? 1 : -1;
    cat.open = [1, 1];
    cat.pose = 'stand';
    cat.stride = cat.run = 1;
    await this.move(
      1.7,
      (p) => {
        camera.x = mix(from, to, ease.both(p));
        camera.zoom = 1 + 0.05 * Math.sin(p * Math.PI);
        // It is ahead of the camera at first, and the camera catches up.
        const x = mix(start, end, n === LAST ? ease.both(p) * 0.4 + ease.soft(p) * 0.6 : ease.soft(p));
        cat.walk(x - cat.x);
        cat.x = x;
        this.paintTo(mix(Math.max(paintedFrom, x - 6 * this.big), paintedTo, p ** 3));
      },
      ease.even,
    );
    cat.stride = 0;
    camera.zoom = 1;
    // The sun takes its time. The person does not have to.
    this.busy = false;
    this.focusPage();
    if (n === LAST) {
      cat.pose = 'sit';
      this.setFree();
    } else if (wasFree) this.setFree();
    else await this.toTitle();
    this.hurried();
  }

  private hurried() {
    this.rate = 1;
    const n = this.wanted;
    this.wanted = null;
    if (n !== null) this.go(n);
  }

  /** The end: the cat jumps to its place in the title bar, and is the logo again. */
  async finish(place: DOMRect): Promise<void> {
    this.rate = 1;
    this.wanted = null;
    await this.play(async () => {
      const { cat, camera } = this;
      this.busy = true;
      this.free = false;
      if (this.page) this.leave(this.page);
      this.host.bars('0vh');
      cat.open = [1, 1];
      cat.happy = 0;
      cat.purring = false;
      if (this.still) return;
      if (cat.folded > 0) await this.unfold();
      if (cat.x - camera.x > this.w * 0.36 && cat.y > -4) await this.runTo(camera.x + this.w * 0.32, 0.62, ease.start);
      const unit = place.width / 32;
      this.landing = { x: place.left + 4.9 * unit, y: place.top + 15.8 * unit, unit };
      this.later(0.6, () => this.also(0.34, (p) => cat.fold(p)));
      await this.jump(() => [camera.x + place.left + place.width / 2, place.bottom - this.ground - 2], 0.85, this.h * 0.12, unit);
    });
    this.cat.alpha = 0;
  }

  // ------------------------------------------------------ what the cat does

  private async runTo(x: number, seconds: number, e: Ease, each?: () => void) {
    const { cat } = this;
    const from = cat.x;
    cat.dir = x < from ? -1 : 1;
    cat.pose = 'stand';
    cat.stride = cat.run = 1;
    await this.move(
      seconds,
      (p) => {
        const next = mix(from, x, p);
        cat.walk(next - cat.x);
        cat.x = next;
        each?.();
      },
      e,
    );
    cat.stride = 0;
  }

  /** `to` is asked again on the way, because a page can move under it. */
  private async jump(to: () => Point, seconds: number, height: number, size: number) {
    const { cat } = this;
    const from = { x: cat.x, y: cat.y, size: cat.size };
    cat.pose = 'crouch';
    cat.stride = 0;
    await this.move(0.11, (p) => (cat.squash = -0.16 * p));
    cat.pose = 'jump';
    const far = to()[0] - from.x;
    if (Math.abs(far) > 2) cat.dir = Math.sign(far);
    await this.move(
      seconds,
      (p) => {
        const [x, y] = to();
        cat.x = mix(from.x, x, p);
        cat.y = mix(from.y, y, p) - height * 4 * p * (1 - p);
        cat.size = mix(from.size, size, p);
        cat.squash = 0.1 * Math.sin(p * Math.PI);
        cat.tilt = (p - 0.5) * 0.55 * cat.dir * (height > 30 ? 1 : 0.3);
      },
      ease.even,
    );
    cat.tilt = 0;
    cat.pose = 'crouch';
    this.also(0.2, (p) => (cat.squash = -0.2 * (1 - p)));
  }

  /** From the eyes to the whole cat. */
  private async unfold() {
    const { cat } = this;
    const from = cat.folded;
    this.onTitle = false;
    this.hintAt = Infinity;
    cat.pose = 'logo';
    cat.open = [1, 1];
    await this.move(0.36, (p) => cat.fold(from * (1 - p)));
    cat.pose = 'stand';
    await this.wait(0.12);
  }

  private perch(): Point {
    return [this.pageN * this.stepWide + this.title.left + 44, this.title.top - 3 - this.ground];
  }
  private mark(): Mark {
    return { x: this.title.left + this.pageN * this.stepWide - this.camera.x + 1, y: this.title.top - 25, unit: 2 };
  }

  /** Up on the title, and curl up until only the eyes are left. */
  private async toTitle() {
    const { cat } = this;
    const x = this.perch()[0];
    if (Math.abs(cat.x - x) > this.w * 0.3) {
      const near = x + (cat.x > x ? 90 : -60);
      await this.runTo(near, clamp(Math.abs(near - cat.x) / 900, 0.25, 0.8), ease.soft);
    }
    await this.jump(() => this.perch(), 0.46, 46, 2.2);
    cat.dir = 1;
    cat.pose = 'logo';
    await this.wait(0.2);
    await this.move(0.44, (p) => cat.fold(p));
    cat.open = [1, 0];
    this.onTitle = true;
    if (this.hintAt === Infinity) this.hintAt = this.t + 2.2;
  }

  private setFree() {
    this.free = true;
    this.pointer.movedAt = this.t;
    this.sat = 0;
  }

  /** Wake it, or call it back. */
  toggle() {
    if (this.busy) return;
    const { cat } = this;
    if (this.pageN === LAST) {
      if (this.free) this.pounce(cat.x + cat.dir * 60, -90);
      return;
    }
    // Who found it needs no hint again.
    const back = this.free || !this.onTitle;
    void this.play(async () => {
      this.free = false;
      this.hintAt = -Infinity;
      cat.happy = cat.tilt = cat.squash = cat.stride = 0;
      cat.purring = false;
      if (back) return this.toTitle();
      await this.unfold();
      const beside = Math.min(190, this.w * 0.2);
      await this.jump(() => [this.camera.x + this.title.left + beside, 0], 0.46, 60, this.big);
      this.splash(cat.x, 0, 8, 0.8);
      this.setFree();
    });
  }

  /** Where it may stand beside a page, so it never covers a button. */
  private beside(): number {
    const x = this.title.right + 17 * this.big;
    return x < this.w - 140 ? x : 50;
  }

  private pounce(x: number, y: number) {
    this.nextPounce = this.t + 1.1;
    this.free = false;
    void this.play(async () => {
      await this.jump(() => [x, 0], 0.5, clamp(-y - 12 * this.big + 40, 34, this.h * 0.3), this.big);
      this.splash(this.cat.x, 0, 8, 0.8);
      this.setFree();
    });
  }

  /** It follows you, sits, pounces, and falls asleep. */
  private roam(dt: number) {
    const { cat, pointer } = this;
    const goal = clamp(pointer.here ? pointer.x : cat.x - this.camera.x, this.beside(), this.w - 70) + this.camera.x;
    const way = goal - cat.x;
    const far = Math.abs(way);
    cat.size += (this.big - cat.size) * 0.2;

    if (this.t - pointer.movedAt > 8) {
      this.pace = cat.stride = 0;
      cat.pose = 'logo';
      cat.open = [0, 0];
      this.rested += dt;
      if (this.rested > 1.1 && cat.eyesAt) {
        this.rested = 0;
        const [x, y] = cat.eyesAt[1];
        this.puffs.push({ x: x + 10, y: y - 22, r: 1.1 + Math.random() * 0.6, sway: Math.random() * 6, life: 1, sleep: true });
      }
      return;
    }

    cat.open = [1, 1];
    const there = far < (this.pace > 5 ? 14 : 64);
    this.pace = mix(this.pace, there ? 0 : clamp(far * 3.2, 70, 760), 1 - Math.exp(-dt * 7));
    if (this.pace > 8) {
      if (!there) cat.dir = Math.sign(way);
      const step = Math.min(this.pace * dt, far);
      cat.run = clamp((this.pace - 190) / 240);
      cat.stride = clamp(this.pace / 90);
      cat.walk(step);
      cat.x += step * Math.sign(way);
      cat.pose = 'stand';
      this.sat = 0;
      this.walked += step;
      if (this.walked > this.big * 8) {
        this.walked = 0;
        this.prints.push({ x: cat.x - cat.dir * this.big * 3, y: this.big * (1.6 + (this.prints.length & 1) * 1.5), dir: cat.dir, life: 1 });
      }
      return;
    }
    cat.stride *= 0.8;
    this.sat += dt;
    if (this.sat > 0.35) cat.pose = 'sit';
    if (far > 12 && far < 64) cat.dir = Math.sign(way);
    const height = this.ground - pointer.y;
    const fast = pointer.here && pointer.speed > 900 && this.t > this.nextPounce;
    if (fast && far < 110 && height > 13 * this.big && height < this.h * 0.42) this.pounce(cat.x + way * 0.6, -height);
  }

  // ---------------------------------------------------------------- pages

  /** `wait` keeps a page out of sight until the cat is on its way. */
  private show(n: number): HTMLElement {
    this.page = this.host.mount(n);
    this.pageN = n;
    this.page.classList.add('wait');
    this.measure();
    return this.page;
  }
  private leave(page: HTMLElement) {
    page.classList.add('out');
    page.inert = true;
    setTimeout(() => !this.gone.signal.aborted && this.host.unmount(page), 1500);
  }
  private focusPage() {
    const e = this.page?.querySelector<HTMLElement>('[data-first]') ?? this.page?.querySelector<HTMLElement>('h1');
    e?.focus({ preventScroll: true });
    this.measure();
  }

  // -------------------------------------------------------------- pictures

  private focus([x, y]: Point, zoom: number) {
    this.camera.zoom = zoom;
    this.camera.x = x - this.w / 2;
    this.camera.y = y - (this.h * 0.5 - this.ground) / zoom;
  }

  private paintTo(x: number) {
    this.painted = Math.max(this.painted, x);
  }

  private frame = (now: number) => {
    if (this.gone.signal.aborted) return;
    const real = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    // With less motion a scene is over at once, and nothing sways.
    const dt = real * (this.still ? 40 : this.rate);
    if (!this.still) this.t += real;
    for (const m of [...this.moves]) {
      if (m.scene !== null && m.scene !== this.scene) continue;
      m.at += dt;
      const p = clamp(m.at / m.seconds);
      m.each(m.ease(p));
      if (p < 1) continue;
      this.moves.splice(this.moves.indexOf(m), 1);
      m.done();
    }
    if (this.free) this.roam(real);
    this.pointer.speed *= Math.exp(-real * 6);
    this.view.zoom = this.camera.zoom;
    this.mixColors();
    this.watch(real);
    this.cat.step(this.still ? 1 : Math.min(0.05, dt));
    this.cat.mark = this.landing ?? (this.page && this.mark());

    const { under, over, dpr } = this;
    under.setTransform(dpr, 0, 0, dpr, 0, 0);
    under.globalAlpha = 1;
    under.fillStyle = this.col.paper;
    under.fillRect(0, 0, this.w, this.h);
    this.drawLandscape();
    this.drawPrints(real);
    this.drawDust();
    over.setTransform(1, 0, 0, 1, 0, 0);
    over.clearRect(0, 0, over.canvas.width, over.canvas.height);
    over.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawDrops(real);
    this.drawPuffs(real);
    if (this.cat.alpha > 0 && (this.cat.to - this.cat.from > 0.004 || this.cat.folded > 0)) this.cat.draw(over, this.sheet, this.t, this.view, this.col);
    this.drawName();
    this.placePages();
    requestAnimationFrame(this.frame);
  };

  private mixColors() {
    const { day, night } = INKS[this.accent];
    this.col.paper = blend(PAPER.day, PAPER.night, this.night);
    this.col.ink = blend(day, night, this.night);
    this.col.washAlpha = mix(0.55, 0.12, this.night);
  }

  /** The eyes look at you, or at what you write. */
  private watch(dt: number) {
    const { cat, pointer } = this;
    const [ex, ey] = cat.eyesAt?.[0] ?? [0, 0];
    let [x, y] = [0, 0];
    if (this.t - this.typed.at < 1.3 && this.pageN === 0) [x, y] = [60 + this.typed.length * 9, 120];
    else if (pointer.here) [x, y] = [pointer.x - ex, pointer.y - ey];
    const far = Math.hypot(x, y) || 1;
    const much = Math.min(1, far / 110) / far;
    cat.look = [x * much, y * much];

    if (!cat.purring) return;
    if (this.t > this.purrUntil) {
      cat.purring = false;
      cat.happy = 0;
    }
    this.nextHeart -= dt;
    if (this.nextHeart < 0 && cat.eyesAt) {
      this.nextHeart = 0.34;
      const [hx, hy] = cat.eyesAt[1];
      this.puffs.push({ x: hx + 6 + Math.random() * 14, y: hy - 14, r: 1 + Math.random() * 0.7, sway: Math.random() * 6, life: 1 });
    }
  }

  private placePages() {
    for (const p of this.host.painting.parentElement!.querySelectorAll<HTMLElement>('[data-page]'))
      p.style.transform = `translate3d(${Number(p.dataset.page) * this.stepWide - this.camera.x}px,0,0)`;

    const { cat, host } = this;
    const here = !this.busy && cat.alpha > 0 && !!cat.eyesAt;
    host.cat.hidden = !here;
    const m = this.mark();
    if (here) {
      const eyes = cat.folded > 0.9;
      const [x, y] = eyes ? [m.x + 27, m.y] : this.view.at(cat.x, cat.y - 10 * cat.size);
      const [w, h] = eyes ? [80, 48] : [34 * cat.size, 26 * cat.size];
      host.cat.style.width = `${w}px`;
      host.cat.style.height = `${h}px`;
      host.cat.style.transform = `translate(${x - w / 2}px,${y - h / 2}px)`;
    }
    const hint = this.onTitle && this.pageN < 2 && this.hintAt > 0 && this.t > this.hintAt;
    host.hint.classList.toggle('on', hint);
    if (hint) host.hint.style.transform = `translate(${m.x + 72}px,${m.y - 15}px)`;
  }

  /** A painting in the colors of the day or of the night. */
  private tone(art: Art, night: boolean): HTMLCanvasElement {
    const ground = art === 'ground' || art === 'ground2';
    const key = `${art}/${night}/${ground ? this.accent : ''}`;
    const made = this.tones.get(key);
    if (made) return made;
    const picture = this.pictures[art];
    const c = document.createElement('canvas');
    c.width = picture.width;
    c.height = picture.height;
    const x = c.getContext('2d')!;
    x.filter = night ? NIGHT[art] : 'none';
    x.drawImage(picture, 0, 0);
    x.filter = 'none';
    const tint = ground ? INKS[this.accent].tint : night && art === 'sky' ? '#5a62a8' : undefined;
    if (tint) {
      x.globalCompositeOperation = 'color';
      x.fillStyle = tint;
      x.fillRect(0, 0, c.width, c.height);
      x.globalCompositeOperation = 'destination-in';
      x.drawImage(picture, 0, 0);
    }
    this.tones.set(key, c);
    return c;
  }

  /** One stroke. `done` below 1 is a stroke that is being painted, with the hairs of the brush at its end. */
  private stroke(art: Art, x: number, y: number, w: number, h: number, done: number, seed = 0) {
    if (done <= 0 || x > this.w || x + w < 0) return;
    const { under: c, dpr } = this;
    for (const night of [false, true]) {
      const alpha = night ? this.night : 1 - this.night;
      if (alpha < 0.01) continue;
      const picture = this.tone(art, night);
      c.globalAlpha = alpha;
      if (done >= 1) {
        c.drawImage(picture, x, y, w, h);
        continue;
      }
      const hairs = Math.min(150, Math.round(h / 1.5));
      for (let i = 0; i < hairs; i++) {
        const q = i / hairs;
        const reach = clamp(done * 1.2 - noise(q * 5 + seed) * 0.11 - noise(q * 31 + seed) * 0.045 - noise(q * 90 + seed) ** 4 * 0.05);
        if (reach <= 0) continue;
        // On whole pixels, or a light line shows between two hairs.
        const top = Math.round((y + q * h) * dpr) / dpr;
        const bottom = Math.round((y + ((i + 1) / hairs) * h) * dpr) / dpr;
        c.drawImage(picture, 0, q * picture.height, picture.width * reach, picture.height / hairs, x, top, w * reach, bottom - top);
      }
    }
    c.globalAlpha = 1;
  }

  /** The place of something far away. It moves less than the camera: `depth` is how much. */
  private far(at: number, depth: number): [x: number, zoom: number] {
    const zoom = 1 + (this.camera.zoom - 1) * (depth + 0.3);
    const x = at * this.w - (this.camera.x - LAST * this.stepWide) * depth;
    return [this.w / 2 + (x - this.w / 2) * zoom, zoom];
  }

  private drawLandscape() {
    const { under: c, w, h, ground, added } = this;
    if (this.night > 0.02) {
      c.fillStyle = '#fff';
      for (let i = 0; i < 60; i++) {
        c.globalAlpha = this.night * (0.25 + 0.5 * noise(i * 9.1)) * (0.6 + 0.4 * Math.sin(this.t * 1.3 + i * 2));
        const x = (SPECKS[i] * 1.2 * w - this.camera.x * 0.015 + 9 * w) % (1.05 * w);
        c.beginPath();
        c.arc(x, SPECKS[i + 70] * ground * 0.75, 0.6 + SPECKS[i + 140] * 1.1, 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
    }

    let [x, z] = this.far(-0.06, 0.04);
    this.stroke('sky', x, 0, 1.12 * w * z, h * 0.66, added.sky, 3);

    if (added.sun > 0) {
      [x, z] = this.far(0.7, 0.02);
      const r = Math.min(w * 0.17, h * 0.19) * z;
      const y = ground - h * mix(-0.12, 0.37, ease.lateEnd(added.sun));
      const tall = (r * 2 * this.pictures.sun.height) / this.pictures.sun.width;
      // It comes up from behind the ground.
      c.save();
      c.beginPath();
      c.rect(0, 0, w, ground);
      c.clip();
      this.stroke('sun', x - r, y - tall / 2, r * 2, tall, 1);
      c.restore();
    }

    [x, z] = this.far(0.3, 0.12);
    this.stroke('hills', x, ground - h * 0.29 * z, 0.86 * w * z, h * 0.36 * z, added.hills, 11);

    if (added.home > 0) {
      [x, z] = this.far(0.86, 0.2);
      const wide = Math.min(w * 0.13, h * 0.17) * z;
      const tall = (wide * this.pictures.home.height) / this.pictures.home.width;
      const foot = ground + h * 0.012;
      c.save();
      c.beginPath();
      c.rect(x - wide, foot - tall * 1.3 * ease.end(added.home), wide * 2, tall * 1.5);
      c.clip();
      this.stroke('home', x - wide / 2, ground - tall + h * 0.022, wide, tall, 1);
      c.restore();
    }

    [x, z] = this.far(-0.05, 0.3);
    this.stroke('shore', x, ground - h * 0.13 * z, 0.5 * w * z, h * 0.2 * z, added.shore, 23);

    // One stroke of ground for each page, and one more at each end for the run.
    const wide = w * 1.34;
    for (let n = -1; n <= PAGES; n++) {
      const start = n * this.stepWide - w * 0.11;
      const [sx, sy] = this.view.at(start, -h * 0.028);
      const { zoom } = this.camera;
      this.stroke(n & 1 ? 'ground2' : 'ground', sx, sy, wide * zoom, h * 0.21 * zoom, Math.min(1, (this.painted - start) / wide), n * 7 + 40);
    }
  }

  private splash(x: number, y: number, count: number, power: number) {
    for (let i = 0; i < count; i++)
      this.drops.push({ x, y, vx: (Math.random() - 0.5) * 330 * power, vy: -(90 + Math.random() * 230) * power, r: ((1 + Math.random() * 3) * this.big) / 4, life: 1 });
  }

  private drawPrints(dt: number) {
    const c = this.under;
    this.prints = this.prints.filter((p) => (p.life -= dt / 6) > 0);
    c.fillStyle = this.col.paper;
    for (const p of this.prints) {
      const [x, y] = this.view.at(p.x, p.y);
      const r = this.big * 0.62 * this.camera.zoom;
      c.globalAlpha = Math.min(1, p.life * 2) * 0.5;
      c.beginPath();
      c.ellipse(x, y, r * 1.2, r * 0.8, 0, 0, 7);
      c.fill();
      for (const toe of [-1, 0, 1]) {
        c.beginPath();
        c.arc(x + (toe * 0.95 + p.dir * 0.9) * r, y - r * (1.25 - 0.25 * Math.abs(toe)), r * 0.4, 0, 7);
        c.fill();
      }
    }
    c.globalAlpha = 1;
  }

  private drawDrops(dt: number) {
    const c = this.over;
    this.drops = this.drops.filter((p) => (p.life -= dt * 1.25) > 0);
    c.fillStyle = this.col.ink;
    for (const p of this.drops) {
      p.vy += 760 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      c.globalAlpha = Math.min(1, p.life * 2);
      c.beginPath();
      c.arc(...this.view.at(p.x, p.y), p.r * this.camera.zoom, 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
  }

  /** Hearts when it purrs, and a z when it sleeps. */
  private drawPuffs(dt: number) {
    const c = this.over;
    this.puffs = this.puffs.filter((p) => (p.life -= dt / 1.7) > 0);
    for (const p of this.puffs) {
      const up = 1 - p.life;
      c.save();
      c.globalAlpha = Math.min(1, p.life * 1.6);
      c.fillStyle = c.strokeStyle = this.col.ink;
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

  /** Gold and ink in the air, for some depth. */
  private drawDust() {
    const { under: c, w, h, t } = this;
    for (let i = 0; i < 22; i++) {
      const depth = 0.5 + SPECKS[i + 30];
      const wide = 1.2 * w;
      const x = (((SPECKS[i] * 1.4 * w - this.camera.x * depth + Math.sin(t * 0.25 + i) * 26) % wide) + wide) % wide;
      const gold = i % 3 > 0;
      c.fillStyle = gold ? '#c9a14a' : this.col.ink;
      c.globalAlpha = (gold ? 0.5 : 0.16) * (0.6 + 0.4 * Math.sin(t * 0.8 + i));
      c.beginPath();
      c.arc(x - 0.1 * w, SPECKS[i + 200] * h * 0.9 + Math.sin(t * 0.35 + i * 1.7) * 14, 0.8 + depth * 0.8, 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
  }

  private layOutName() {
    for (const d of NAME_LINES) {
      const rough = pointsOn(d, 24);
      const length = Math.max(1.5, rough.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - rough[i][0], p[1] - rough[i][1]), 0));
      this.nameLines.push({ points: pointsOn(d, Math.ceil(length * 2) + 1), from: this.nameLength, length });
      // The brush needs a moment to the next line.
      this.nameLength += length + 3;
    }
  }

  /** The name under the cat, as far as the brush has written it. */
  private drawName() {
    if (this.name.alpha <= 0 || this.name.written <= 0) return;
    const s = clamp(this.cat.size * 0.15, 1.5, 2.7);
    const left = this.w / 2 - 46.4 * s;
    const top = this.h * 0.44 + 15.5 * this.cat.size;
    const b = cleanSheet(this.sheet, this.over, this.col.ink);
    this.nameLines.forEach(({ points, from, length }, n) => {
      const count = Math.floor(clamp((this.name.written * this.nameLength - from) / length) * (points.length - 1));
      for (let i = 0; i < count; i++) {
        b.lineWidth = s * (n === this.nameLines.length - 1 ? NAME_DOT : NAME_STROKE * (0.88 + noise(i * 0.09 + n * 7) * 0.24));
        b.beginPath();
        b.moveTo(left + points[i][0] * s, top + points[i][1] * s);
        b.lineTo(left + points[i + 1][0] * s, top + points[i + 1][1] * s);
        b.stroke();
      }
    });
    settle(b, this.col, left - 10, top - 20 * s, 110 * s, 60 * s, 0.8);
    this.over.save();
    this.over.setTransform(1, 0, 0, 1, 0, 0);
    this.over.globalAlpha = this.name.alpha;
    this.over.drawImage(this.sheet, 0, 0);
    this.over.restore();
  }

  // ------------------------------------------------------------ the person

  private resize = () => {
    const before = this.w;
    this.w = innerWidth;
    this.h = innerHeight;
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.ground = Math.round(this.h * 0.775);
    this.stepWide = this.w * 1.12;
    this.big = clamp(Math.min(this.w * 0.0052, this.h * 0.0062), 3, 6);
    for (const c of [this.host.painting, this.host.actor, this.sheet]) {
      c.width = this.w * this.dpr;
      c.height = this.h * this.dpr;
    }
    this.host.painting.parentElement!.style.setProperty('--ground', `${this.ground}px`);
    if (!before || !this.page) return;
    const place = ((this.cat.x - this.camera.x) / before) * this.w;
    this.camera.x = this.pageN * this.stepWide;
    if (this.painted > 0) this.painted = Math.max(this.painted, this.camera.x + this.w * 1.35);
    this.measure();
    if (this.onTitle) [this.cat.x, this.cat.y] = this.perch();
    else this.cat.x = this.camera.x + clamp(place, 60, this.w - 60);
  };

  private listen() {
    const { cat, painting } = this.host;
    const { signal } = this.gone;
    addEventListener('resize', this.resize, { signal });
    addEventListener(
      'pointermove',
      (e) => {
        const p = this.pointer;
        const way = Math.hypot(e.clientX - p.x, e.clientY - p.y);
        const now = performance.now();
        p.speed = Math.max(p.speed, (way / Math.max(8, now - p.at)) * 1000);
        if (way > 1.5) p.movedAt = this.t;
        Object.assign(p, { x: e.clientX, y: e.clientY, at: now, here: true });
      },
      { signal },
    );
    document.documentElement.addEventListener('pointerleave', () => (this.pointer.here = false), { signal });

    // A hand that goes to and fro over the cat strokes it.
    cat.addEventListener(
      'pointermove',
      (e) => {
        const now = performance.now();
        if (now - this.stroked.at > 500) this.stroked.way = 0;
        this.stroked.at = now;
        this.stroked.way += Math.abs(e.movementX) + Math.abs(e.movementY);
        if (this.stroked.way < 150) return;
        this.purrUntil = this.t + 1.1;
        this.cat.purring = true;
        this.cat.happy = 1;
      },
      { signal },
    );
    cat.addEventListener(
      'click',
      (e) => {
        // From the keyboard: there is no double click.
        if (e.detail === 0) return this.toggle();
        this.cat.blink();
        this.also(0.3, (p) => (this.cat.squash = -0.14 * Math.sin(p * Math.PI)), ease.even);
      },
      { signal },
    );
    cat.addEventListener('dblclick', () => this.toggle(), { signal });
    // A click on the paper is a drop of ink, and a cat goes after it.
    painting.addEventListener(
      'click',
      (e) => {
        if (this.busy) return;
        this.splash(e.clientX + this.camera.x, e.clientY - this.ground, 7, 0.6);
        if (this.free && this.t > this.nextPounce - 0.6)
          this.pounce(clamp(e.clientX, this.beside(), this.w - 70) + this.camera.x, e.clientY - this.ground);
      },
      { signal },
    );
  }
}
