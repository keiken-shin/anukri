/* The quiet pages: Guide, Brand, Film, News and Contact. The address opens them: #guide, #guide-privacy, #guide-how/the-idea, #brand, #film, #news, #contact. */
import { Cat, clamp } from '../../src/components/welcome/cat.ts';
import catFile from '../../docs/design/logo/anukri-cat.svg?raw';
import eyesFile from '../../public/anukri-mark.svg?raw';
import release from '../release.json';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const still = matchMedia('(prefers-reduced-motion:reduce)').matches, body = document.body;

/* The guide: a list of rows on its first page, and a list with the cat beside each topic */
const topics = $$('#chapters article'), groups = Map.groupBy(topics, (a) => a.dataset.group);
const LOOK = {
  Begin: ['door', '#ffd25e'],
  Read: ['glass', '#a9c9f1'],
  Work: ['ink', '#f7b69b'],
  'Run it': ['stove', '#b7dcc3'],
  Trust: ['key', '#ffd25e'],
  'Under the floor': ['lamp', '#a9c9f1'],
};
const picture = (name) => `art/${name}.webp`;
const link = (a) => el('a', { href: `#${a.id}`, textContent: a.dataset.title });
for (const [name, all] of groups) {
  $('#list').append(el('section', {}, el('img', { src: picture(LOOK[name][0]), alt: '', loading: 'lazy' }), el('div', {}, el('h2', { textContent: name }), el('div', {}, ...all.map(link)))));
  const group = el('details', {}, el('summary', { textContent: name }), ...all.map(link));
  group.name = 'group';
  $('#topics').append(group);
}

/* Inside a topic, its parts stand under it in the list, and the cat walks along them as you read */
let topic = null, parts = [];
function sitAt(a) {
  const box = $('#topics'), seat = a.checkVisibility() ? a : a.closest('details').firstElementChild;
  const y = seat.getBoundingClientRect(), top = box.getBoundingClientRect().top;
  box.style.setProperty('--y', `${Math.max(0, (y.top + y.bottom) / 2 - top - 24)}px`);
}
function here() {
  if (!topic) return;
  const at = parts.findLast((h) => h.getBoundingClientRect().top < 140);
  const id = at && scrollY > 40 ? at.id : topic.id;
  const links = $$('#topics a');
  const now = links.find((a) => a.hash === `#${id}`);
  links.forEach((a) => (a === now ? a.setAttribute('aria-current', a.closest('.parts') ? 'location' : 'page') : a.removeAttribute('aria-current')));
  sitAt(now);
}
addEventListener('scroll', here, { passive: true });
new ResizeObserver(here).observe($('#topics'));

function open(a) {
  topic = a ?? null;
  topics.forEach((x) => x.classList.toggle('open', x === a));
  body.classList.toggle('reading', !!a);
  $('#where').ariaExpanded = 'false';
  $('.parts')?.remove();
  if (!a) return;
  const { group, art, title } = a.dataset, i = topics.indexOf(a), own = $$('#topics a').find((x) => x.hash === `#${a.id}`);
  body.style.setProperty('--band', LOOK[group][1]);
  $('#art').src = picture(art);
  $('#art').hidden = false;
  $('#group').textContent = group;
  $('#where').firstElementChild.textContent = title;
  parts = $$('h2', a);
  if (parts.length > 1) own.after(el('div', { className: 'parts' }, ...parts.map((h) => el('a', { href: `#${h.id}`, textContent: h.textContent }))));
  own.closest('details').open = true;
  const turn = (to, word, className) => (to ? [el('a', { href: `#${to.id}`, className }, el('small', { textContent: word }), el('b', { textContent: to.dataset.title }))] : []);
  $('#turn').replaceChildren(...turn(topics[i - 1], 'Before', 'before'), ...turn(topics[i + 1], 'Next', 'next'));
}
$('#where').onclick = (e) => {
  const b = e.currentTarget;
  b.ariaExpanded = b.ariaExpanded !== 'true';
  if (b.ariaExpanded === 'true') here();
};

/* Search. It gives lines of the guide, and never an answer of its own. */
const LINES = topics.flatMap((a) => {
  let place = a.id;
  return $$('h2,p,li,tr,blockquote', a)
    .filter((e) => !(e.tagName === 'P' && e.closest('li,blockquote')))
    .map((e) => ({ a, e, s: e.textContent.replace(/\s+/g, ' ').trim(), place: e.id ? (place = e.id) : place }))
    .filter((l) => l.s.length > 3);
});
const STOP = new Set('a an the is are be it its i my me you your we to of in on at for and or with do does did can will if this that how what when who where which as from by about'.split(' '));
const ALSO = {
  pdf: 'pdf document', price: 'license apache', cost: 'license apache', buy: 'license apache', free: 'license apache',
  leave: 'goes out', leaves: 'goes out', send: 'goes out', sent: 'goes out', internet: 'web goes', offline: 'web goes', telemetry: 'telemetry usage',
  export: 'save draft', everything: 'data', remove: 'delete', forget: 'undo notes', memory: 'notes', gpu: 'graphics model fits', phone: 'windows limits', mac: 'windows mac',
  keyboard: 'shortcuts', keys: 'shortcuts', mic: 'microphone', ocr: 'handwritten scanned', image: 'pictures',
};
const stem = (w) => w.replace(/(ings?|ed|es|s)$/, (m) => (w.length - m.length > 2 ? '' : m));
function search(text) {
  const asked = (text.toLowerCase().match(/[a-z0-9.+]+/g) ?? []).filter((w) => !STOP.has(w));
  const words = [...new Set(asked.flatMap((w) => [w, ...(ALSO[w]?.split(' ') ?? [])]).map(stem))];
  const tests = words.map((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.+]/g, '\\$&')}`, 'i'));
  const rare = tests.map((r) => 1 / Math.sqrt(1 + LINES.filter((l) => r.test(l.s)).length));
  const worth = (l) => tests.reduce((sum, r, i) => sum + (r.test(l.s) ? rare[i] : 0) + (r.test(l.a.dataset.title) ? rare[i] * 3.5 : 0), 0) / (1 + l.s.length / 900);
  const hits = LINES.map((l) => ({ l, v: worth(l) })).filter((x) => x.v > 0.02).sort((a, b) => b.v - a.v).slice(0, 6);
  return [words, hits.map((x) => x.l)];
}
const q = $('#find'), found = $('#found');
let goal = null;
function look() {
  const [words, hits] = search(q.value), on = !!q.value.trim();
  body.classList.toggle('searching', on);
  found.replaceChildren();
  if (!on) return;
  if (!hits.length) return found.append(el('p', { textContent: 'The guide does not say that, so I do not guess.' }));
  found.append(...hits.map((l) => {
    const line = el('span');
    for (const w of (l.s.length > 170 ? `${l.s.slice(0, 167)}...` : l.s).split(/(\s+)/)) {
      line.append(words.some((x) => w.toLowerCase().replace(/^[^a-z0-9]+/, '').startsWith(x)) ? el('em', { textContent: w }) : w);
    }
    const a = el('a', { href: `#${l.place}` }, el('b', { textContent: l.a.dataset.title }), line);
    a.onclick = (e) => {
      e.preventDefault();
      goal = l.e;
      if (location.hash === a.hash) route();
      else location.hash = a.hash;
    };
    return a;
  }));
}
q.oninput = look;
$('.find').onsubmit = (e) => {
  e.preventDefault();
  $('a', found)?.click();
};

/* Brand: the logo is a book, then a cat, then only its eyes */
const SAY = [
  ['First it is a book.', 'The line begins as a page that lies open in front of you.'],
  ['Then it is a cat.', 'Cats stay home, and so do your documents. One eye sleeps, and the other is open for you.'],
  ['Then only the eyes.', 'When the logo is very small, you see a dot and a dash. In Morse code, that is the letter A.'],
];
const pull = $('#pull'), cv = $('#logo'), c = cv.getContext('2d'), sheet = el('canvas'), cat = new Cat();
cat.snap('logo');
let p = 0.5, drawing = false, last = 0;
const say = () => {
  const [h, s] = SAY[pull.value < 32 ? 0 : pull.value < 78 ? 1 : 2];
  $('#logot').textContent = h;
  $('#logos').textContent = s;
};
pull.oninput = say;
say();
function draw(now) {
  if (!drawing) return;
  requestAnimationFrame(draw);
  const dt = Math.min(0.05, (now - last) / 1e3), d = Math.min(devicePixelRatio, 2), w = cv.clientWidth, h = cv.clientHeight;
  last = now;
  if (cv.width !== Math.round(w * d)) {
    for (const k of [cv, sheet]) {
      k.width = Math.round(w * d);
      k.height = Math.round(h * d);
    }
  }
  p = still ? pull.value / 100 : p + (pull.value / 100 - p) * (1 - Math.exp(-dt * 7));
  const u = Math.min(w / 27, h / 22.4);
  c.setTransform(d, 0, 0, d, 0, 0);
  c.clearRect(0, 0, w, h);
  Object.assign(cat, { size: u, x: 13.7 * u, y: h - u, open: [1, 0], nextBlink: 9 });
  cat.step(dt);
  cat.eyes = clamp((p - 0.36) * 9);
  if (p < 0.52) {
    cat.from = 0;
    cat.to = 0.24 + 0.76 * clamp(p / 0.42);
  } else cat.fold(clamp((p - 0.62) / 0.36));
  cat.draw(c, sheet, now / 1e3, { at: (x, y) => [x, y], zoom: 1 }, { ink: '#202065', paper: 'rgba(0,0,0,0)', wash: sheet, washAlpha: 0 });
}
const FILES = { cat: catFile, eyes: eyesFile };
for (const b of $$('[data-copy]')) {
  const was = b.textContent;
  b.onclick = async () => {
    b.textContent = await navigator.clipboard.writeText(FILES[b.dataset.copy]).then(() => 'Copied', () => 'Not allowed here');
    setTimeout(() => (b.textContent = was), 1600);
  };
}
const INKS = [['Neel', '#202065', '#fff'], ['Sun', '#ffd25e'], ['Peach', '#f7b69b'], ['Sky', '#a9c9f1'], ['Leaf', '#b7dcc3'], ['Paper', '#fffaf0']];
$('#inks').append(...INKS.map(([name, ink, text = '#202065']) => {
  const e = el('p', { textContent: name }, el('span', { textContent: ink }));
  Object.assign(e.style, { background: ink, color: text });
  return e;
}));
$('#icons').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) $('#iconname').textContent = b.ariaLabel;
};

/* Film: one drawn sign until it plays, then the controls of the browser */
$('#start').onclick = () => {
  const m = $('#movie');
  m.controls = true;
  m.focus();
  m.play();
};

/* The download. release.json names the installer of the last release; while it is empty, there is none to give. */
if (release.version) {
  const { version, file, bytes } = release, href = `https://github.com/keiken-shin/anukri/releases/download/v${version}/${file}`;
  for (const a of [$('#first'), $('#take')]) {
    Object.assign(a, { href, textContent: 'Download for Windows' });
    delete a.dataset.go;
  }
  $('#what').textContent = `Free and open source. Version ${version}, ${Math.max(1, Math.round(bytes / 1e6))} MB, for Windows. Windows can show a warning, because the installer is not signed yet.`;
  $('#now').textContent = `Version ${version} is out. Anukri is still early, so tell us what does not work.`;
  $('#code').hidden = false;
}

/* The way in and out */
const TITLES = { guide: 'Guide', brand: 'One line.', film: 'The film', news: 'What is up.', contact: 'Say hello.' }, SITE = document.title;
let was = 0;
function route() {
  const h = decodeURIComponent(location.hash.slice(1)), at = h.startsWith('guide') ? 'guide' : ['brand', 'film', 'news', 'contact'].includes(h) ? h : '', before = body.dataset.at;
  if (!before && at) was = scrollY;
  body.dataset.at = at;
  body.classList.toggle('read', !!at);
  body.classList.toggle('walk', !at);
  $('#book').hidden = !at;
  globalThis.reading = !!at;
  $$('#nav a').forEach((a) => (a.hash.slice(1) === at ? a.setAttribute('aria-current', 'page') : at && a.removeAttribute('aria-current')));
  if (at !== 'film') $('#movie').pause();
  const drew = drawing;
  drawing = at === 'brand';
  if (drawing && !drew) requestAnimationFrame(draw);
  q.value = '';
  look();
  const now = topics.find((a) => a.id === h.split('/')[0]), name = now?.dataset.title ?? TITLES[at];
  open(now);
  document.title = at ? `${name} - Anukri` : SITE;
  if (!at) {
    if (before) dispatchEvent(new CustomEvent('walk', { detail: { to: h, was } }));
    return;
  }
  $$('.view').forEach((v) => (v.hidden = v.dataset.view !== at));
  $('#title').textContent = name;
  const place = goal ?? (h.includes('/') ? document.getElementById(h) : null);
  if (place) place.scrollIntoView({ block: goal && goal.tagName !== 'H2' ? 'center' : 'start', behavior: 'instant' });
  else scrollTo({ top: 0, behavior: 'instant' });
  if (goal && !still) goal.animate([{ background: '#ffd25e' }, { background: '#ffd25e00' }], 2600);
  goal = null;
  here();
  if (before !== undefined && !place) $('#title').focus({ preventScroll: true });
}
addEventListener('hashchange', route);
route();
