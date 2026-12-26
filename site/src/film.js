/* The film. Its time line is the tail of the cat: the cat walks as long as the film plays, and you can pull it to another place.
The bar has the color of the scene. With a mouse, the cursor over the picture is the ball of yarn of the first load. */
import './poses.js';
import { Cat, clamp, mix } from '../../src/components/welcome/cat.ts';
import { clock } from '../../src/services/fileText.ts';

const $ = (s) => document.querySelector(s);
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
const LENGTH = 81.6; // until the file tells it
const INK = '#202065', SUN = '#ffd25e';
/* Where a story starts, and the color of each scene: the ones the film is painted with */
const STORIES = [[0, 'Mia found a cat.'], [21.8, 'Grandma never wrote a recipe.'], [35.2, 'Sam slept through the lecture.'], [50.4, "Leo's speech is tomorrow."], [64.6, 'All of it stays home.'], [72.6, 'Take it home.']];
const SCENES = [[0, SUN], [6.4, '#f7b69b'], [21.8, '#b7dcc3'], [35.2, '#a9c9f1'], [50.4, SUN], [64.6, '#f7a98a'], [72.4, '#1f2263', SUN]];
const now = (list, t) => list.findLast(([from]) => t >= from);

const screen = $('#screen'), pic = $('#pic'), m = $('#movie'), seek = $('#seek'), rail = $('#rail'), pp = $('#pp'), mute = $('#mute'), full = $('#full');
const length = () => m.duration || LENGTH;
let begun = false, held = null, over = null, says = '';

function play() {
  begun = true;
  $('#start').hidden = true;
  m.play().catch(() => 0); // The person can press pause before it starts
}
const toggle = () => (m.paused ? play() : m.pause());
/** Go to a second of the film. */
function to(t) {
  held = clamp(t, 0, length() - 0.1);
  if (m.readyState && !m.seeking) m.currentTime = held;
}
/** The hand lets go: be exactly there, and play on if it played. */
function drop(on) {
  if (held !== null) m.currentTime = held;
  held = null;
  if (on || !begun) play();
}
const at = () => held ?? m.currentTime;

/* Hands */
$('#start').onclick = () => {
  play();
  pp.focus({ preventScroll: true });
};
m.onclick = toggle;
pp.onclick = toggle;
mute.onclick = () => (m.muted = !m.muted);
full.onclick = () => {
  if (document.fullscreenElement) return void document.exitFullscreen();
  if (!begun) play();
  // An iPhone can only show the film itself on the whole screen
  if (screen.requestFullscreen) screen.requestFullscreen().catch(() => 0);
  else m.webkitEnterFullscreen?.();
};
let played = false;
seek.onpointerdown = () => {
  played = !m.paused;
  m.pause();
};
seek.oninput = () => to(seek.value * length());
seek.onchange = () => drop(played);
seek.onpointerup = seek.onpointercancel = () => {
  if (held === null && played) play();
};
rail.onpointermove = (e) => (over = e.pointerType === 'mouse' ? e.clientX : null);
rail.onpointerleave = () => (over = null);
document.querySelectorAll('[data-from]').forEach((b) => (b.onclick = () => {
  to(+b.dataset.from);
  drop(true);
  screen.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
}));
screen.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
  if (step) {
    to(at() + step);
    drop(!m.paused);
  } else if (e.key === 'k' || (e.key === ' ' && e.target.tagName !== 'BUTTON')) toggle();
  else if (e.key === 'm') mute.click();
  else if (e.key === 'f') full.click();
  else return;
  e.preventDefault();
};

/* Signs */
function signs() {
  const on = !m.paused;
  screen.classList.toggle('on', on);
  pp.ariaLabel = on ? 'Pause' : m.ended ? 'Play again' : 'Play';
  mute.ariaLabel = m.muted ? 'Sound on' : 'Sound off';
  screen.classList.toggle('quiet', m.muted);
  full.ariaLabel = document.fullscreenElement ? 'Small again' : 'Whole screen';
}
for (const e of ['play', 'pause', 'ended', 'volumechange']) m.addEventListener(e, signs);
document.addEventListener('fullscreenchange', signs);
m.onwaiting = () => (says = 'One moment');
m.onplaying = m.onseeked = () => {
  says = '';
  if (held !== null && Math.abs(held - m.currentTime) > 0.1 && !m.seeking) m.currentTime = held;
};
m.onerror = () => (says = 'The film does not load.');
signs();

/* The cat on its line */
const cv = $('#rail canvas'), c = cv.getContext('2d'), sheet = document.createElement('canvas'), cat = new Cat();
cat.snap('lying');
cat.speed = 9;
const U = innerWidth > 820 ? 2.1 : 1.75, FIRST = 27 * U, LAST = 15 * U; // One unit of the logo box, and how much of the line the cat needs behind it and before it
seek.style.left = `${FIRST - 22}px`;
seek.style.right = `${LAST - 22}px`;
function fit(canvas, w, h) {
  const d = Math.min(devicePixelRatio, 2), W = Math.round(w * d), H = Math.round(h * d);
  if (canvas.width !== W || canvas.height !== H) [canvas.width, canvas.height] = [W, H];
  return d;
}
let x = null;
function line(t, dt) {
  const w = rail.clientWidth, h = rail.clientHeight, d = fit(cv, w, h), place = (s) => mix(FIRST, w - LAST, clamp(s / length()));
  fit(sheet, w, h);
  const goal = place(at()), before = x ?? goal, ink = getComputedStyle(rail).color, on = !m.paused && !says;
  x = still || Math.abs(goal - before) < 0.05 ? goal : mix(before, goal, 1 - Math.exp(-dt * 12));
  const way = Math.abs(x - before) / dt, moves = way > 60;
  cat.pose = m.ended ? 'sitting' : on || moves ? 'trail' : 'lying';
  cat.run = clamp(way / 500);
  cat.stride = still ? 0 : mix(cat.stride, moves ? 1 : on ? 0.6 : 0, 1 - Math.exp(-dt * 8));
  // The film is long and the line is short, so the cat takes more steps than its way needs
  cat.walk(Math.abs(x - before) + (on ? dt * U * 11 : 0));
  Object.assign(cat, { size: U, x, y: h - 15, open: [says ? 0 : 1, 0], happy: m.ended ? 1 : 0 });
  const left = rail.getBoundingClientRect().left;
  cat.look = over === null ? [0.2, 0] : [clamp((over - left - x) / 120, -1, 1), -0.2];
  cat.step(dt);

  const y = cat.y - 1.25 * U;
  c.setTransform(d, 0, 0, d, 0, 0);
  c.clearRect(0, 0, w, h);
  c.strokeStyle = c.fillStyle = ink;
  c.lineCap = 'round';
  const stroke = (a, b, wide, alpha) => {
    if (b <= a) return;
    c.globalAlpha = alpha;
    c.lineWidth = wide;
    c.beginPath();
    c.moveTo(a, y);
    c.lineTo(b, y);
    c.stroke();
  };
  stroke(x + 13 * U, w - 3, 2, 0.4);
  stroke(3, x - 24 * U, 2.5 * U, 1);
  c.globalAlpha = 1;
  // A knot where each story starts
  const near = over === null ? null : (over - left - FIRST) / (w - FIRST - LAST) * length();
  for (const [from] of STORIES.slice(1)) {
    const k = place(from);
    c.beginPath();
    c.arc(k, y, near !== null && now(STORIES, clamp(near, 0, length()))[0] === from ? 6 : 4, 0, 7);
    c.fill();
  }
  cat.draw(c, sheet, still ? 0 : t, { at: (a, b) => [a, b], zoom: 1 }, { ink, paper: 'rgba(0,0,0,0)', wash: sheet, washAlpha: 0 });

  // The words: what plays, or what is under the mouse
  const s = clamp(near ?? at(), 0, length()), name = says || now(STORIES, s)[1], time = `${clock(Math.floor(s))} / ${clock(Math.floor(length()))}`;
  if ($('#scene').textContent !== name) $('#scene').textContent = name;
  if ($('#clock').textContent !== time) $('#clock').textContent = time;
  if (document.activeElement !== seek || held === null) seek.value = at() / length();
  const told = `${clock(Math.floor(at()))}, ${now(STORIES, at())[1]}`;
  if (seek.getAttribute('aria-valuetext') !== told) seek.setAttribute('aria-valuetext', told);
  const [, field, on2 = INK] = now(SCENES, at());
  screen.style.setProperty('--field', field);
  screen.style.setProperty('--line', on2);
}

/* The ball of yarn is the cursor. It rolls behind the hand, and its thread behind it. */
const yarn = $('#yarn'), b = yarn.getContext('2d'), fine = matchMedia('(hover: hover) and (pointer: fine)').matches && !still;
let hand = null, moved = 0, down = 0, turn = 0, seen = 0, thread = [];
screen.classList.toggle('fine', fine);
pic.addEventListener('pointermove', (e) => {
  moved = performance.now();
  if (e.pointerType !== 'mouse') return;
  const r = pic.getBoundingClientRect(), p = [e.clientX - r.left, e.clientY - r.top];
  if (!hand || seen < 0.05) thread = Array.from({ length: 22 }, () => [...p]);
  hand = p;
});
pic.addEventListener('pointerleave', () => (hand = null));
pic.addEventListener('pointerdown', () => (down = 1));
screen.addEventListener('pointermove', () => (moved = performance.now()));
function ball(dt) {
  const idle = !m.paused && performance.now() - moved > 1800;
  screen.classList.toggle('idle', idle);
  if (!fine) return;
  seen = mix(seen, hand && !idle ? 1 : 0, 1 - Math.exp(-dt * 14));
  const w = pic.clientWidth, h = pic.clientHeight, d = fit(yarn, w, h);
  b.setTransform(d, 0, 0, d, 0, 0);
  b.clearRect(0, 0, w, h);
  if (seen < 0.02 || !thread.length) return;
  const was = thread[0][0];
  thread.forEach((p, i) => {
    const goal = i ? thread[i - 1] : hand ?? p, f = 1 - Math.exp(-dt * (i ? 34 : 26));
    p[0] += (goal[0] - p[0]) * f;
    p[1] += (goal[1] - p[1]) * f;
  });
  const [X, Y] = thread[0], style = getComputedStyle(rail), ink = style.color, paper = getComputedStyle($('#bar')).backgroundColor;
  down *= Math.exp(-dt * 9);
  turn += (X - was) / 30;
  const r = 30 * mix(0.4, 1, seen) * (1 - down * 0.22);
  b.globalAlpha = seen;
  b.strokeStyle = b.fillStyle = ink;
  b.lineCap = b.lineJoin = 'round';
  b.lineWidth = 4;
  b.beginPath();
  b.moveTo(X, Y);
  // A thread is never straight: it swings more the further it is from the ball
  const swing = Math.min(1, Math.hypot(X - thread.at(-1)[0], Y - thread.at(-1)[1]) / 60);
  const soft = thread.map(([a, z], i) => [a + Math.cos(i * 0.62 - turn) * Math.min(i, 9) * swing, z + Math.sin(i * 0.62 - turn) * Math.min(i, 9) * 1.5 * swing]);
  for (let i = 1; i < soft.length - 1; i++) b.quadraticCurveTo(...soft[i], (soft[i][0] + soft[i + 1][0]) / 2, (soft[i][1] + soft[i + 1][1]) / 2);
  b.stroke();
  b.save();
  b.translate(X, Y);
  b.beginPath();
  b.arc(0, 0, r, 0, 7);
  b.fill();
  b.clip();
  b.rotate(turn);
  b.strokeStyle = paper;
  b.lineWidth = 1.6;
  b.globalAlpha = seen * 0.38;
  for (const k of [0, 1, 2]) for (const s of [-1, 1]) {
    b.beginPath();
    b.arc(s * r * 1.25, 0, r * (0.62 + k * 0.24), 0, 7);
    b.stroke();
  }
  b.restore();
  b.save();
  b.translate(X, Y);
  b.scale(r / 30, r / 30);
  b.strokeStyle = b.fillStyle = paper;
  // The middle is quiet, so the sign is easy to read
  b.fillStyle = ink;
  b.beginPath();
  b.arc(0, 0, 17, 0, 7);
  b.fill();
  b.fillStyle = paper;
  b.lineWidth = 4;
  b.beginPath();
  if (m.paused) {
    b.moveTo(-4.5, -7);
    b.lineTo(7, 0);
    b.lineTo(-4.5, 7);
    b.closePath();
    b.fill();
  } else {
    b.lineWidth = 5;
    b.moveTo(-5, -6);
    b.lineTo(-5, 6);
    b.moveTo(5, -6);
    b.lineTo(5, 6);
  }
  b.stroke();
  b.restore();
}

let shown = false, last = 0;
function frame(ms) {
  if (!shown) return;
  requestAnimationFrame(frame);
  const dt = clamp((ms - last) / 1e3, 0.001, 0.05);
  last = ms;
  line(ms / 1e3, dt);
  ball(dt);
}
/** The page of the film comes or goes. */
export function film(on) {
  if (!on) m.pause();
  if (on && !shown) requestAnimationFrame(frame);
  shown = on;
}
