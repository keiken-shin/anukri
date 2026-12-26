/* One line, and it is the tail of the cat. The scroll walks the cat, and the tail draws each stop behind it.
At the end the whole tail winds back into the cat. Nothing else is drawn here. */
import { Cat, POSES, clamp, mix, noise, pointsOn } from '../../src/components/welcome/cat.ts';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
const soft = (x) => {
  x = clamp(x);
  return x * x * x * (x * (6 * x - 15) + 10);
};
const IDS = ['home', 'ask', 'listen', 'write', 'stays', 'get'], N = 420, LONG = 1.5;
const FIELD = ['#ffd25e', '#f7b69b', '#a9c9f1', '#b7dcc3', '#ffd25e', '#1f2263'], DUSK = ['#ffd25e', '#f29a78', '#8a5a94', '#1f2263'];
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const blend = (a, b, t) => `rgb(${rgb(a).map((v, i) => Math.round(mix(v, rgb(b)[i], t)))})`;
const over = (a, b, t) => t < .5 ? blend(a, '#fff3dd', t * 2) : blend('#fff3dd', b, t * 2 - 1);
const stops = IDS.map((id) => document.getElementById(id)), world = $('#world'), field = $('#field'), nav = $$('#nav span:first-child a');
const cv = $('#ink'), c = cv.getContext('2d'), root = document.documentElement;
/* The walking cat is the logo cat on short legs, and its tail lies behind it. It sits at Ask, and lies down at Listen and Stays in. */
const L0 = POSES.logo, H0 = L0.line, LEGS = [
  [
    23.6,
    20.7,
    23.6,
    25.2
  ],
  [23.6, 20.7, 23.6, 25.2],
  [6.6, 20.3, 6.4, 25.2],
  [6.6, 20.3, 6.4, 25.2]
];
POSES.trail = {
  line: [
    'M-9 25.15C-3 25.15 -5 18 -1.4 17.4C.6 17.1 2.4 18.6 4 17.6',
    'M4 17.6C5 12.4 9 9.6 14 9.6C16 9.6 17.6 9.9 19 10.6',
    H0[2],
    H0[3],
    'M24.8 20.7H6.4'
  ],
  legs: LEGS,
  legSize: 1
};
POSES.sitting = {
  line: [
    'M-9 25.15H1C4.6 25.15 5.4 23.4 5.6 20.4',
    ...POSES.sit.line.slice(1, 4),
    'M21 15.2C20 17.6 20.6 21.6 21.2 25.15'
  ],
  legs: [
    [
      21.2,
      25.15,
      21.2,
      25.15
    ],
    [21.2, 25.15, 21.2, 25.15],
    [6, 21.4, 13.6, 25.15],
    [6, 21.4, 13.6, 25.15]
  ],
  legSize: 1
};
POSES.lying = {
  line: [
    'M-9 25.15H-1C1.4 25.15 3 25 3.6 24.05',
    'M3.6 24.05C4 17.45 8.6 14.05 14 14.05C16 14.05 17.6 14.35 19 15.05',
    'M19 15.05L19.9 10.75L23.2 13.65H25.2L28.4 10.75L28.7 16.45',
    'M28.7 16.45C29.7 20.45 28.9 25.15 24.8 25.15',
    'M24.8 25.15H10.4'
  ],
  legs: LEGS.map(() => [16, 25.15, 16, 25.15]),
  legSize: 1
};
const cat = new Cat();
cat.snap('logo');
cat.nextBlink = 3;
const LOGO = cat.poses.logo, REST = [null, 'sitting', 'lying', 'trail', 'lying', null];
let W, H, G, L, U, S, M, phone, shapes = [];
const known = [];
const giant = () => phone ? {
  x: W / 2 - .4 * U,
  u: U
} : { x: .014 * W - 2.35 * U + 16 * U, u: U };
const small = () => ({ x: (phone ? .79 : .885) * W, u: S });
const tail = () => small().x - 25 * S;
function size() {
  W = innerWidth;
  H = innerHeight;
  phone = W < 821 && H > W * .9;
  G = H - (phone ? 66 : 84);
  U = phone ? Math.min(W / 28.5, H * .4 / 20) : Math.min((G - 30) / 21.35, W / 37);
  S = phone ? Math.min(5, H * .0064) : Math.min(H * .0118, W * .0071);
  M = phone ? 22 : giant().x - 16 * U + 8.35 * U;
  L = G - 1.25 * S;
  const d = Math.min(devicePixelRatio, 2);
  cv.width = W * d;
  cv.height = H * d;
  c.setTransform(d, 0, 0, d, 0, 0);
  $('#track').style.height = (1 + 5 * LONG) * H + 'px';
  shapes = [];
}
/* What the tail draws at each stop: a path in the window, from the left edge to the cat.
Whole pixels: while the page slides, the parts of a pixel change, and each change would draw the whole path again. */
const box = (el, i) => {
  const r = el.getBoundingClientRect(), s = stops[i].getBoundingClientRect();
  return {
    l: Math.round(r.left - s.left),
    r: Math.round(r.right - s.left),
    t: Math.round(r.top - s.top),
    b: Math.round(r.bottom - s.top)
  };
};
const down = (x, y, t) => {
  const a = t + 9 * S, b = G - 19 * S, e = W - 10;
  return phone ? `L${W - 38} ${y}Q${e} ${y} ${e} ${y + 28}L${e} ${Math.max(y + 28, G - 41 * S)}C${e} ${Math.max(y + 28 + 6 * S, G - 27 * S)} ${t + 90} ${G - 32 * S} ${t + 12} ${G - 26 * S}C${t - 50} ${G - 20 * S} ${t - 60} ${L} ${t} ${L}` : `L${x} ${y}C${x + .075 * W} ${y} ${a + .1 * W} ${b - .05 * H} ${a} ${b}C${t - .03 * W} ${b + .05 * H} ${t - .075 * W} ${L} ${t} ${L}`;
};
const paths = {
  1: () => {
    const r = box($('#page .here'), 1), p = box($('#page'), 1), y = r.b + S * (phone ? 1.25 : 1.55) + (phone ? 0 : 5), t = tail(), l = p.l + 6, a = phone ? 0 : l - .13 * W;
    return `M0 ${L}L${a} ${L}C${a + (l - a) * .95} ${L} ${a + (l - a) * .45} ${y} ${l} ${y}` + down(p.r - 6, y, t);
  },
  3: () => {
    const r = box($('#write .out'), 3), y = mix(r.t, r.b, .56), t = tail();
    return `M0 ${L}C${M * .75} ${L} ${M * .05} ${y} ${r.l - 14} ${y}` + down(Math.max(...$$('#write .words button').map((b) => box(b, 3).r)) + 2 * S, y, t);
  },
  4: () => {
    const e = EDGE(), k = phone ? 26 : 50, r = W - e;
    return `M${e + Math.max(9 * S, k + 4)} ${L}L${e + k} ${L}Q${e} ${L} ${e} ${L - k}L${e} ${e + k}Q${e} ${e} ${e + k} ${e}L${r - k} ${e}Q${r} ${e} ${r} ${e + k}L${r} ${L - k}Q${r} ${L} ${r - k} ${L}`;
  }
};
const EDGE = () => phone ? 27 : 64, GIVE = () => EDGE() - (phone ? 9 : 19);
const talk = { grow: 1, on: false, at: 0, loud: .6 };
const wavePhone = (t) => {
  const y = .52 * H, a = .1 * H, on = talk.on ? 3.2 : .5, l = 40, r = W - 40;
  return pointsOn(`M0 ${L}L8 ${y + 34}Q8 ${y} ${l} ${y}` + down(0, y, tail()), N).map(([x, v]) => {
    if (Math.abs(v - y) > 1 || x < l || x > r) return [x, v];
    const s = (x - l) / (r - l);
    return [x, Math.min(G - 38 * S, v + Math.sin(s * 44) * Math.sin(Math.PI * s) ** .8 * (noise(s * 8 + 3 + t * on) ** 1.7 * 1.9 + .08) * a * talk.loud * talk.grow)];
  });
};
const wave = (t) => {
  if (phone) return wavePhone(t);
  const e = tail(), y = (phone ? .68 : .66) * H, a = (phone ? .15 : .2) * H, on = talk.on ? 3.2 : .5;
  return Array.from({ length: N }, (_, i) => {
    const s = i / (N - 1), env = Math.sin(Math.PI * s) ** .8, v = noise(s * (phone ? 8 : 13) + 3 + t * on) ** 1.7 * 1.9 + .08;
    const at = mix(L, y, soft(s * 5) * soft((1 - s) * 5)), dev = Math.sin(s * (phone ? 46 : 62)) * a * env * v * talk.loud * talk.grow, room = L - at + 1;
    return [s * e, dev > 0 ? at + room * Math.tanh(dev / room) : at + dev];
  });
};
const paper = { x: 0, y: 0, vx: 0, vy: 0, held: null };
function elastic(pts) {
  const el = $('#paper'), b = box(el, 4), cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2, e = EDGE();
  const over = [
    [
      -(b.l - e),
      -1,
      0
    ],
    [b.r - (W - e), 1, 0],
    [-(b.t - e), 0, -1],
    [b.b - G, 0, 1]
  ];
  return pts.map(([x, y]) => {
    for (const [o, dx, dy] of over) if (o > 0) {
      const on = dx ? Math.abs(x - (dx < 0 ? e : W - e)) < 60 : Math.abs(y - (dy < 0 ? e : L)) < 60;
      if (on) {
        const d = (dx ? y - cy : x - cx) / 120;
        const k = GIVE() * (1 - Math.exp(-2.2 * o / GIVE())) * Math.exp(-d * d);
        x += dx * k;
        y += dy * k;
      }
    }
    return [x, y];
  });
}
function shape(j, t, dt) {
  if (j === 2) return wave(t);
  const d = paths[j](), goal = known[j]?.d === d ? known[j].at : (known[j] = { d, at: pointsOn(d, N) }).at, was = shapes[j];
  if (!was || still || j === 4) return shapes[j] = goal.map((p) => [...p]), j === 4 ? elastic(goal) : goal;
  const f = 1 - Math.exp(-dt * 7);
  was.forEach((p, i) => {
    p[0] += (goal[i][0] - p[0]) * f;
    p[1] += (goal[i][1] - p[1]) * f;
  });
  return j === 4 ? elastic(was) : was;
}
let pos = null, last = 0, went = 0, pointer = null;
const place = () => {
  const y = scrollY / (LONG * H), i = Math.min(4, Math.floor(y));
  return i + soft((y - i - .16) / .68);
};
const goto = (i) => scrollTo({ top: i * LONG * H, behavior: still ? 'auto' : 'smooth' });
/* Corners cut twice make a smooth curve, for the giant. */
const round = (p) => p.flatMap((a, k) => k ? [[mix(p[k - 1][0], a[0], .25), mix(p[k - 1][1], a[1], .25)], [mix(p[k - 1][0], a[0], .75), mix(p[k - 1][1], a[1], .75)]] : [a]).concat([p.at(-1)]);
function frame(now) {
  if (globalThis.reading) return void setTimeout(() => requestAnimationFrame(frame), 120);
  const t = now / 1e3, dt = Math.min(.05, t - last || .016);
  last = t;
  const want = place();
  if (pos === null || still) pos = want;
  const before = pos;
  pos += (want - pos) * (1 - Math.exp(-dt * 9));
  if (Math.abs(want - pos) < 1e-4) pos = want;
  const way = clamp(pos - 3), cam = pos < 3 ? pos : 3 + soft(way / .4), end = clamp(pos - 4), first = clamp(pos), i = Math.round(pos);
  // Colors and words
  const f = Math.min(4, Math.floor(pos));
  const e3 = end * 3, k3 = Math.min(2, Math.floor(e3));
  field.style.backgroundColor = end ? blend(DUSK[k3], DUSK[k3 + 1], e3 - k3) : over(FIELD[f], FIELD[f + 1], pos - f);
  const ink = blend('#202065', '#ffd25e', soft((end - .46) / .05));
  root.style.setProperty('--ink', ink);
  world.style.transform = `translate3d(${-cam * W}px,0,0)`;
  stops[4].style.opacity = end ? 1 - clamp(end * 3) : 1;
  const lift = soft((way - .34) / .26), top4 = end ? 0 : mix(L, EDGE(), lift);
  stops[4].style.clipPath = lift < 1 ? `inset(${top4}px 0 0 0)` : '';
  $('#home .side').style.opacity = $('#home .big').style.opacity = 1 - clamp(first * 9);
  stops[5].style.opacity = clamp((end - .97) * 40);
  if (i !== frame.i) {
    frame.i = i;
    stops.forEach((s, k) => s.inert = k !== i);
    nav.forEach((a, k) => k === i ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'));
    if (i !== 2) hush();
    if (i === 4 && !still) {
      paper.vx = 900;
      paper.vy = -260;
    }
  }
  // The cat: a giant at both ends, small on the way
  const A = giant(), B = small(), up = still ? first > .5 ? 1 : 0 : soft(first * 1.7), back = still ? end > .5 ? 1 : 0 : soft((end - .3) / .7), big = Math.max(1 - up, back), walk = 1 - big;
  cat.size = Math.exp(mix(Math.log(A.u), Math.log(B.u), walk));
  const left = EDGE() + 18.6 * S, gone = W + 18 * S, out = soft((way - .14) / .24), home = soft((way - .48) / .48), turned = way > .45;
  cat.x = end > 0 ? mix(mix(left, EDGE() + 30 * S, soft(end / .3)), A.x, back) : turned ? mix(gone + 26 * S, left, home) : mix(mix(A.x, B.x, soft(first * 1.25)), gone + 14 * S, out);
  cat.y = G;
  const speed = Math.abs(pos - before) / dt;
  went += (clamp(speed * 3) - went) * (1 - Math.exp(-dt * 8));
  cat.stride = still ? 0 : went * walk * (end ? 0 : 1);
  cat.walk((pos - before) * W * .62);
  if (pointer) {
    const e = cat.eyesAt?.[0] ?? [0, 0];
    cat.look = [clamp((pointer[0] - e[0]) / 260, -1, 1), clamp((pointer[1] - e[1]) / 260, -1, 1)];
  }
  if (i === 1) cat.look = [.1, -1];
  else if (i === 3) cat.look = [-.6, -.9];
  cat.open = end > .5 ? [near ? 1 : 0, 0] : [1, 0];
  cat.step(dt);
  cat.facing = turned && end < .16 ? -1 : 1;
  const rest = REST[i] ?? 'trail', w = 1 - soft(Math.abs(pos - i) / .13), T = cat.poses.trail, R = cat.poses[rest], out0 = end ? 27.4 : mix(phone ? 27.4 : (W + 90 - A.x) / U + 16, 27.4, clamp(first * 7));
  // The tail pulls in before the cat walks, and lets go again at the end, so it never folds under the cat
  const long = end ? soft(back) : first < .12 ? mix(phone ? 1 : ((W + 90 - A.x) / U + 8.6) / 20, 1, first / .12) : 1 - soft((first - .12) / .16), drag = end ? 1 - soft(end / .15) : 1;
  const J = [26].map((k) => [mix(T[k][0], R[k][0], w), mix(T[k][1], R[k][1], w)])[0];
  cat.line = LOGO.map(([x, y], k) => {
    const rx = mix(T[k][0], R[k][0], w), ry = mix(T[k][1], R[k][1], w);
    if (k > 25) return [mix(rx, x, big), mix(ry, y, big)];
    const lx = x > 7.4 ? 7.4 + (x - 7.4) * long : x, q = (k / 25) ** 2, ax = lx + (J[0] - LOGO[26][0]) * q, ay = Math.min(25.15, y + (J[1] - LOGO[26][1]) * q);
    return [mix(mix(ax, rx, drag), lx, big), mix(mix(ay, ry, drag), y, big)];
  });
  const grown = soft(walk * 1.6 - .6);
  cat.legs = LEGS.map((l, k) => {
    const g = l.map((v, n) => mix(v, POSES[rest].legs[k][n], w)), h = k > 1 ? mix(g[0], 11, big) : g[0];
    return [h, mix(g[1], 20.7, big), mix(h, g[2], grown), mix(20.7, g[3], grown)];
  });
  cat.legSize = 1;
  const bobbed = cat.shape(t).map((p, k) => k < 26 ? [mix(cat.line[k][0], p[0], 0), mix(cat.line[k][1], p[1], (k / 25) ** 3)] : p), body = bobbed.map((p) => cat.place(...p)), u = cat.size, taper = end > 0 ? 1 - soft((back - .75) / .25) : soft(first * 5), thin = 2.5 * S;
  for (let k = 0; k < 24; k++) body[k][1] += (1 - soft(k / 24)) ** 2 * taper * (2.5 * u - thin) / 2;
  const calm = Math.min(1, big * walk * 5);
  if (calm > .01) for (let n = 0; n < 24; n++) for (let k = 12; k < 40; k++) for (const x of [0, 1]) body[k][x] = mix(body[k][x], (body[k - 1][x] + body[k + 1][x]) / 2, calm * Math.sin(Math.PI * (k - 11) / 29));
  // The line behind the cat
  const tip = body[0], y0 = L, run = [], lead = .55 * W - cam * W;
  for (const j of [Math.floor(cam), Math.floor(cam) + 1]) {
    if (j < 1 || j > 4) continue;
    const off = (j - cam) * W;
    if (off > W) continue;
    if (j === 4) {
      const e = EDGE();
      if (off + e < tip[0] || turned) shape(4, t, dt).forEach(([x, y], k) => {
        const s = k / (N - 1), wide4 = 1 - soft((way - .34) / .08), X = off + x + (s < .3 ? -(e + 60) * wide4 * (1 - s / .3) : s > .7 ? (e + 60) * wide4 * (s - .7) / .3 : 0);
        run.push([turned ? X : Math.min(X, tip[0]), mix(y0, y, lift), 1 + .3 * lift]);
      });
      continue;
    }
    const room = Math.min(tip[0] - off, tail()), q = clamp(cam - j + 1), pts = (j === 2 && (talk.grow = soft((q - .72) / .28)), shape(j, t, dt));
    if (room <= 0 && q < 1) continue;
    const topmost = Math.min(...pts.map((v) => v[1])), press = phone ? 0 : j === 1 ? .3 : .4;
    pts.forEach(([x, y], k) => {
      const s = k / (N - 1), a = q === 1 ? 1 : soft((q - .36 - s * .22) / .42);
      const f = q === 1 ? 1 : Math.max(0, room) / tail();
      run.push([
        off + mix(s * tail(), x, a) * f,
        mix(y0, y, a),
        1 + (j === 2 ? .75 * Math.sin(Math.PI * s) ** 2 : press * Math.exp(-(((y - topmost) / 60) ** 2))) * a
      ]);
    });
  }
  if (cam < 1 && lead < tip[0]) run.unshift([Math.max(lead, -60), y0]);
  else if (run.length && run[0][0] > 0 && cam < 2) run.unshift([Math.max(lead, -60), y0]);
  // At the end the line winds in at an even speed, all the way to the tail. `gone0` is what is in already.
  let line = run, gone0 = 0;
  if (end > 0 && run.length) {
    const way = [...run, tip], long = way.map((p, k) => k ? Math.hypot(p[0] - way[k - 1][0], p[1] - way[k - 1][1]) : 0);
    gone0 = back * long.reduce((a, b) => a + b);
    let k = 1, left = gone0;
    while (k < way.length - 1 && left > long[k]) left -= long[k++];
    const z = clamp(left / (long[k] || 1)), a = way[k - 1], b = way[k];
    line = back >= 1 ? [] : [[mix(a[0], b[0], z), mix(a[1], b[1], z), a[2]], ...run.slice(k)];
  }
  c.clearRect(0, 0, W, H);
  c.strokeStyle = c.fillStyle = ink;
  c.lineCap = c.lineJoin = 'round';
  c.save();
  if (lift > 0 && home < .8) {
    c.beginPath();
    c.rect(0, 0, mix(W + 60, W - EDGE() + 1.6 * S, soft((way - .34) / .08)), H);
    c.clip();
  }
  const leg = (n, w) => {
    const [h, k, p] = cat.leg(n).map((v) => cat.place(...v));
    c.lineWidth = w * u * cat.legSize;
    c.beginPath();
    c.moveTo(...h);
    c.quadraticCurveTo(...k, ...p);
    c.stroke();
  };
  if (cat.legSize > .05) for (const n of [1, 3, 0, 2]) leg(n, mix(1.8, 2.4, grown));
  const fine = u > 14 ? round(round(body)) : body, per = fine.length / body.length, all = [...line, ...fine], from = line.length;
  let far = cam * W * .02 + gone0;
  // Two filled shapes, not thousands of strokes: the pieces, and round joints on top, so no paper shows between them
  // The giant of the last page is an even line, and becomes one bit by bit
  const even = end ? soft((back - .5) / .5) : +!from;
  const wide = (k, s, at) => {
    const inCat = k >= from, grow = inCat ? 1 - (1 - soft((k - from + s) / 24 / per)) * taper : (1 - taper) * soft(1 - (from - k) / 70);
    return mix(thin * mix(all[k][2] ?? 1, all[k + 1]?.[2] ?? 1, s), 2.5 * u, grow) * (.43 + mix(noise(at * .011), noise(at * .0026), even) * .12);
  };
  c.beginPath();
  const joints = new Path2D();
  for (let k = 0; k + 1 < all.length; k++) {
    const a = all[k], b = all[k + 1], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
    if (!d) continue;
    if (Math.max(a[0], b[0]) < -80 || Math.min(a[0], b[0]) > W + 80) {
      far += d;
      continue;
    }
    const n = Math.ceil(d / 26), nx = -dy / d, ny = dx / d, ex = dx / d, ey = dy / d;
    let r = wide(k, 0, far);
    joints.moveTo(a[0] + r, a[1]);
    joints.arc(a[0], a[1], r, 0, 2 * Math.PI);
    for (let m = 0; m < n; m++) {
      const x = a[0] + dx * m / n, y = a[1] + dy * m / n, z = (m + 1) / n, X = a[0] + dx * z, Y = a[1] + dy * z, q = wide(k, z, far + d * z);
      c.moveTo(x + nx * r - ex, y + ny * r - ey);
      c.lineTo(X + nx * q + ex, Y + ny * q + ey);
      c.lineTo(X - nx * q + ex, Y - ny * q + ey);
      c.lineTo(x - nx * r - ex, y - ny * r - ey);
      c.closePath();
      r = q;
    }
    if (k + 2 === all.length) {
      joints.moveTo(b[0] + r, b[1]);
      joints.arc(b[0], b[1], r, 0, 2 * Math.PI);
    }
    far += d;
  }
  c.fill();
  c.fill(joints);
  cat.drawEyes(c, bobbed, (x, y) => cat.place(x, y), u, t);
  c.restore();
  toss(dt);
  requestAnimationFrame(frame);
}
/* Ask: the question is the headline, the line goes to the words that answer it. */
const DOCS = {
  let: ['Rental contract', [
    'The rent is due on the first.',
    'One cat may live in the flat.',
    'Dogs need a letter from the owner.',
    'Tell us two months before you go.'
  ]],
  cake: ['A note from a kitchen drawer', null]
};
const ASK = [
  [
    'May I keep<br>a cat?',
    'Yes. One cat may live with you.',
    'let',
    1
  ],
  ['When do I<br>pay rent?', 'On the first of each month.', 'let', 0],
  ['How do I<br>move out?', 'Tell them two months before.', 'let', 3],
  ['Who gets<br>a slice?', 'Leo. It reads handwriting.', 'cake', 4]
];
let asked = 0;
function ask(n) {
  asked = n % ASK.length;
  const [q, a, d, l] = ASK[asked], [title, lines] = DOCS[d];
  $('#q').innerHTML = q;
  $('#a').textContent = a;
  $('#page').className = 'sheet ' + d;
  $('#page').innerHTML = `<b>${title}</b>` + (lines ? lines.map((s, i) => `<p><span${i === l ? " class=\"here\"" : ""}>${s}</span></p>`).join('') : `<i class="note"><img src="art/note.webp" alt="Handwritten: Apple cake, for Sunday. Four apples, not too sweet. Two eggs, one cup of flour. Bake until it smells good. Save a slice for Leo!"><span class="here"></span></i>`);
}
$('#next').onclick = () => ask(asked + 1);
/* Listen: the spoken word is the headline. The voice is the one of this computer, if it has a local one. */
const SAY = 'The moon pulls the sea. Twice a day, the water comes home.', WORDS = [...SAY.matchAll(/\S+/g)];
let clock;
const word = (i) => {
  talk.at = i;
  const el = $('#word');
  el.textContent = WORDS[i][0].replace(/[.,]/, '');
  el.style.fontSize = '100px';
  el.style.fontSize = Math.min(phone ? 130 : .36 * H, 100 * (phone ? W - 44 : W * .56) / el.offsetWidth) + 'px';
  if (!still) el.animate([{ transform: 'translateY(.12em)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,1.6,.4,1)' });
  $('#heard').textContent = SAY.slice(0, WORDS[i].index + WORDS[i][0].length);
};
function hush() {
  talk.on = false;
  talk.loud = .6;
  clearTimeout(clock);
  globalThis.speechSynthesis?.cancel();
  $('#play').textContent = 'Play a lecture';
  stops[2].classList.remove('on');
  $('#word').style.fontSize = '';
  $('#word').textContent = 'Listen.';
  $('#heard').textContent = 'A lecture becomes words you can read.';
}
function play() {
  if (talk.on) return hush();
  talk.on = true;
  stops[2].classList.add('on');
  $('#play').textContent = 'Stop';
  const end = () => {
    if (talk.on) hush();
  };
  const next = (i) => {
    if (!talk.on) return;
    if (i >= WORDS.length) return end();
    word(i);
    talk.loud = 1;
    clock = setTimeout(next, 190 + WORDS[i][0].length * 62 + (/[.,]/.test(WORDS[i][0]) ? 320 : 0), i + 1);
  };
  const v = globalThis.speechSynthesis?.getVoices().find((x) => x.localService && x.lang.startsWith('en'));
  let heard = false;
  if (v) {
    const s = new SpeechSynthesisUtterance(SAY);
    s.voice = v;
    s.rate = .85;
    s.onboundary = (e) => {
      if (!talk.on || e.name === 'sentence') return;
      heard = true;
      clearTimeout(clock);
      talk.loud = 1;
      word(Math.max(0, WORDS.findLastIndex((w) => w.index <= e.charIndex)));
    };
    s.onend = () => heard && end();
    speechSynthesis.speak(s);
    clock = setTimeout(() => !heard && next(0), 900);
  } else next(0);
}
$('#play').onclick = play;
/* Write: press the words you want back, the line takes the other ones out. */
const swap = () => {
  $$('#write .words button').forEach((x) => {
    x.classList.toggle('out');
    x.setAttribute('aria-pressed', !x.classList.contains('out'));
  });
  $('#back').textContent = $('#write .words button').classList.contains('out') ? 'Go back one version' : 'Go forward again';
};
$$('#write .words button').forEach((b) => b.onclick = () => b.classList.contains('out') && swap());
$('#back').onclick = swap;
/* Stays in: throw the paper, the line gives it back. */
const pe = $('#paper');
let near = false;
pe.onpointerdown = (e) => {
  paper.held = [e.clientX - paper.x, e.clientY - paper.y, e.clientX, e.clientY];
  pe.setPointerCapture(e.pointerId);
};
pe.onpointermove = (e) => {
  if (!paper.held) return;
  const x = e.clientX - paper.held[0], y = e.clientY - paper.held[1];
  paper.vx = (x - paper.x) * 30;
  paper.vy = (y - paper.y) * 30;
  paper.x = x;
  paper.y = y;
};
pe.onpointerup = pe.onpointercancel = () => paper.held = null;
pe.onkeydown = (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    paper.vx = 2600;
    paper.vy = -500;
  }
};
function toss(dt) {
  if (!paper.held) {
    const b = box(pe, 4), e = EDGE(), k = 90;
    for (const [o, ax, s] of [
      [
        e - b.l,
        'vx',
        1
      ],
      [b.r - W + e, 'vx', -1],
      [e - b.t, 'vy', 1],
      [b.b - G, 'vy', -1]
    ]) if (o > 0) paper[ax] += s * o * k * dt * 2;
    paper.vx += -paper.x * 9 * dt;
    paper.vy += -paper.y * 9 * dt;
    const d = Math.exp(-dt * 2.4);
    paper.vx *= d;
    paper.vy *= d;
    paper.x += paper.vx * dt;
    paper.y += paper.vy * dt;
    const m = GIVE() - EDGE() - 14, X = clamp(paper.x, -pe.offsetLeft - m, W - pe.offsetLeft - pe.offsetWidth + m), Y = clamp(paper.y, -pe.offsetTop - m, G - pe.offsetTop - pe.offsetHeight + m);
    if (X !== paper.x) {
      paper.x = X;
      paper.vx *= -.35;
    }
    if (Y !== paper.y) {
      paper.y = Y;
      paper.vy *= -.35;
    }
  } else {
    const l = GIVE() - EDGE() - 14, b = pe.offsetLeft, h = pe.offsetTop;
    paper.x = clamp(paper.x, -b - l, W - b - pe.offsetWidth + l);
    paper.y = clamp(paper.y, -h - l, G - h - pe.offsetHeight + l);
  }
  $('.try').style.opacity = Math.hypot(paper.x, paper.y) > 24 ? 0 : 1;
  pe.style.transform = `translate(${paper.x}px,${paper.y}px) rotate(${clamp(paper.x / 40, -12, 12) - 4}deg)`;
}
/* Hands */
nav.forEach((a, i) => a.onclick = (e) => {
  if (globalThis.reading) return;
  e.preventDefault();
  history.replaceState(null, '', a.hash);
  goto(i);
});
$$('a[data-go]').forEach((a) => a.onclick = (e) => {
  e.preventDefault();
  goto(+a.dataset.go);
});
addEventListener('walk', (e) => {
  size();
  const i = IDS.indexOf(e.detail.to);
  scrollTo({ top: i < 0 ? e.detail.was : i * LONG * H, behavior: 'instant' });
  pos = null;
  frame.i = -1;
});
addEventListener('keydown', (e) => {
  if (globalThis.reading) return;
  const d = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[e.key];
  if (!d || e.target === pe) return;
  e.preventDefault();
  goto(clamp(Math.round(scrollY / (LONG * H)) + d, 0, 5));
});
addEventListener('wheel', (e) => {
  if (!globalThis.reading && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    e.preventDefault();
    scrollBy(0, e.deltaX);
  }
}, { passive: false });
let touch;
addEventListener('touchstart', (e) => touch = e.target === pe ? null : [e.touches[0].clientX, e.touches[0].clientY, scrollY], { passive: true });
addEventListener('touchmove', (e) => {
  if (!touch || globalThis.reading) return;
  const dx = touch[0] - e.touches[0].clientX, dy = touch[1] - e.touches[0].clientY;
  if (Math.abs(dx) > Math.abs(dy) * 1.4) scrollTo({ top: touch[2] + dx * 2.4, behavior: 'instant' });
}, { passive: true });
addEventListener('pointermove', (e) => {
  pointer = [e.clientX, e.clientY];
  const r = $('#take').getBoundingClientRect();
  near = Math.hypot(e.clientX - (r.left + r.right) / 2, e.clientY - (r.top + r.bottom) / 2) < 260;
});
$('#take').onfocus = () => near = true;
$('#take').onblur = () => near = false;
addEventListener('resize', () => {
  if (globalThis.reading) return size();
  const at = place();
  size();
  ask(asked);
  scrollTo({ top: Math.round(at) * LONG * H, behavior: 'instant' });
  pos = null;
});
const wash = new Image();
wash.src = 'art/wash.webp';
await Promise.all([wash.decode(), ...['600 40px "Baloo 2"', '500 40px "Baloo 2"', '400 20px "Atkinson Hyperlegible Next"', '600 20px "Atkinson Hyperlegible Next"'].map((f) => document.fonts.load(f))].map((p) => p.catch(() => 0)));
size();
ask(0);
hush();
const start = IDS.indexOf(location.hash.slice(1));
if (start > 0) scrollTo({ top: start * LONG * H, behavior: 'instant' });
globalThis.walk = { goto, at: () => pos, cat, paper, ask, talk };
requestAnimationFrame((n) => {
  frame(n);
  arrive();
});
/* The cat of #load lies on the real one. Everybody sees the whole drawing on the first page, also on a fast network, and then its sheet fades from the words.
A person who scrolls, clicks or types does not wait for it, and a person who comes from another page of this site has seen it. */
async function arrive() {
  const load = $('#load'), svg = $('svg', load), all = svg.getAnimations({ subtree: true }), time = () => all[0].currentTime % 5000, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const home = !globalThis.reading && !pos, again = document.referrer.startsWith(location.origin);
  if (all.length && (time() > 200 || (home && !again))) {
    let now = !home;
    if (home && !again && time() < 2850) {
      all.forEach((a) => a.playbackRate = 1.25);
      await Promise.race([wait((2850 - time()) / 1.25), globalThis.hurry.then(() => now = true)]);
    }
    const t = time(), to = t > 3100 && t < 3400 ? 3400 : clamp(t, 2650, 3850); // not in the middle of a blink
    if (now) await svg.animate({ opacity: [1, 0] }, { duration: 160, fill: 'forwards' }).finished;
    else {
      all.forEach((a) => a.playbackRate = (to - t) / 380);
      if (to !== t) await wait(380);
      all.forEach((a) => {
        a.pause();
        a.currentTime = to;
      });
    }
    load.style.pointerEvents = 'none';
    await load.animate({ opacity: [1, 0] }, { duration: 260, easing: 'ease-out' }).finished;
  }
  load.remove();
  root.dataset.ready = 1;
}
