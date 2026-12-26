// Tests the built website in a real browser. Run: npm run site && node site/check.mjs [part of a test name]
// The pictures go to site/.check, so you can look at them.
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const root = new URL('dist/', import.meta.url), shots = new URL('.check/', import.meta.url).pathname.slice(1);
mkdirSync(shots, { recursive: true });
const server = await preview({ configFile: new URL('vite.config.js', import.meta.url).pathname.slice(1), preview: { port: 4179, host: '127.0.0.1' }, logLevel: 'error' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-gpu', '--use-angle=d3d11'] });

let bad = 0;
const ok = (name, good, more = '') => {
  if (!good) bad++;
  console.log(good ? 'ok  ' : 'BAD ', name, more);
};
async function open(width, height, options = {}, hash = '') {
  const p = await browser.newPage({ viewport: { width, height }, ...options });
  p.on('pageerror', (e) => ok(`no error in the page at ${width}`, false, e.message));
  p.on('response', (r) => r.status() > 399 && ok('every file is there', false, r.url()));
  await p.goto(url + hash, { referer: url }); // who comes from a page of this site does not wait for the loader
  await p.waitForSelector(hash ? '#title:not(:empty)' : 'html[data-ready]', { timeout: 15000 });
  return p;
}
const shot = (p, name) => p.screenshot({ path: `${shots}${name}.jpg`, type: 'jpeg', quality: 82 });
/** Waits until it is true, for 8 seconds at most. */
const soon = (p, f, arg) => p.waitForFunction(f, arg, { timeout: 8000 }).then(() => true, () => false);
const at = (p) => p.evaluate(() => Math.round(walk.at()));
const go = async (p, i, wait = 1300) => {
  await p.evaluate((k) => scrollTo({ top: k * 1.5 * innerHeight, behavior: 'instant' }), i);
  await p.waitForTimeout(wait);
};

const TESTS = {
  async walk() {
    const p = await open(1440, 860);
    await p.mouse.move(700, 400);
    for (let i = 0; i < 13; i++) {
      await p.mouse.wheel(0, 100);
      await p.waitForTimeout(30);
    }
    await p.waitForTimeout(1500);
    ok('the wheel walks to Ask', (await at(p)) === 1);
    const first = await p.textContent('#q');
    await p.click('#next');
    ok('another question', (await p.textContent('#q')) !== first);
    await p.click('#next');
    await p.click('#next');
    await p.waitForTimeout(900);
    ok('the note comes', await p.evaluate(() => document.querySelector('#page img')?.naturalWidth > 0));
    await go(p, 2);
    await p.click('#play');
    await p.waitForTimeout(1700);
    ok('a word is spoken', (await p.textContent('#word')) !== 'Listen.');
    await p.click('#play');
    ok('it stops', (await p.textContent('#play')) === 'Play a lecture');
    await go(p, 3);
    const out = () => p.evaluate(() => document.querySelector('.words button').classList.contains('out'));
    await p.click('#back');
    ok('back one version', !(await out()));
    await p.click('.words .out');
    ok('press the words', await out());
    await p.close();
  },
  // The first load on a slow network: the files come one after the other, and nothing may stand in a wrong place
  async load() {
    for (const [w, h] of [[1440, 860], [1366, 640], [390, 780]]) {
      const p = await browser.newPage({ viewport: { width: w, height: h } }), late = {};
      const hold = (name, what) => p.route(what, async (r) => { await new Promise((go) => (late[name] = go)); await r.continue(); });
      await hold('style', '**/*.css');
      await hold('program', '**/*.js');
      p.goto(url).catch(() => 0);
      const eye = () => p.evaluate(() => { const r = document.querySelector('#load .eye').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      ok(`the yarn comes before any other file at ${w}`, await soon(p, () => document.querySelector('#load .thread')?.getAnimations()[0]?.currentTime > 2700));
      const seen = await eye();
      late.style();
      ok(`the words need no program for their place at ${w}`, await soon(p, () => { const e = document.querySelector('#home .big'); return !!e && getComputedStyle(e).position === 'absolute'; }));
      const words = () => p.evaluate(() => { const r = document.querySelector('#home .big').getBoundingClientRect(); return [r.left, r.bottom]; });
      const before = await words();
      late.program();
      await p.waitForSelector('html[data-ready]', { timeout: 15000 });
      const after = await words(), real = await p.evaluate(() => walk.cat.eyesAt[0]), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      ok(`the words stay where they are at ${w}`, far(before, after) < 3, `${far(before, after).toFixed(1)} px`);
      ok(`the real cat sits where the yarn cat sat at ${w}`, far(seen, real) < 14, `${far(seen, real).toFixed(1)} px`);
      ok(`the loader is gone at ${w}`, (await p.locator('#load').count()) === 0);
      await p.close();
    }
  },
  // On a fast network everybody sees the whole drawing, but nobody has to wait for it
  async show() {
    const visit = async (act, options = {}) => {
      const p = await browser.newPage({ viewport: { width: 1440, height: 860 } });
      await p.goto(url, options);
      await act?.(p);
      const seen = await p.evaluate(() => new Promise((done) => {
        let eye = 0;
        const start = performance.now(), look = () => {
          const e = document.querySelector('#load .eye');
          if (e) eye = Math.max(eye, e.getBoundingClientRect().width);
          if (document.documentElement.dataset.ready) done({ eye, ms: Math.round(performance.now() - start) });
          else requestAnimationFrame(look);
        };
        look();
      }));
      const where = await p.evaluate(() => location.hash);
      await p.close();
      return { ...seen, where };
    };
    const all = await visit();
    ok('a fast visitor sees the whole cat', all.eye > 60 && all.ms > 1500 && all.ms < 4000, `${all.ms} ms`);
    const quick = await visit((p) => p.mouse.wheel(0, 100));
    ok('a scroll ends the loader', quick.ms < 1200, `${quick.ms} ms`);
    const press = await visit((p) => p.mouse.click(1000, 560));
    ok('a click ends it too, and presses nothing under it', press.ms < 1200 && !press.where, `${press.ms} ms`);
    const back = await visit(null, { referer: url });
    ok('it does not come twice', back.ms < 1200, `${back.ms} ms`);
  },
  async calm() {
    const p = await browser.newPage({ viewport: { width: 1440, height: 860 }, reducedMotion: 'reduce' });
    await p.route('**/*.js', () => {});
    p.goto(url).catch(() => 0);
    ok('less motion: the cat is there while the page loads, and it lies still', await soon(p, () => { const l = document.querySelector('#load svg'); return l && !l.getAnimations({ subtree: true }).length && l.querySelector('.eye').getBoundingClientRect().width > 20; }));
    await p.close();
  },
  async paper() {
    const p = await open(1440, 860);
    await go(p, 4, 2600);
    const a = await p.locator('#paper').boundingBox();
    await p.mouse.move(a.x + 60, a.y + 80);
    await p.mouse.down();
    await p.mouse.move(a.x + 700, a.y + 120, { steps: 12 });
    await p.mouse.up();
    ok('the letter comes back', await soon(p, (a) => { const b = document.querySelector('#paper').getBoundingClientRect(); return Math.hypot(a.x - b.x, a.y - b.y) < 30; }, a));
    await go(p, 5, 1600);
    await p.hover('#take');
    await p.waitForTimeout(500);
    ok('one eye opens', await p.evaluate(() => walk.cat.open[0] === 1));
    await p.click('#nav a[href="#listen"]');
    await p.waitForTimeout(2600);
    ok('the menu walks back', (await at(p)) === 2);
    await p.close();
  },
  async guide() {
    const p = await open(1440, 860);
    await p.click('#nav a[href="#guide"]');
    ok('the guide opens', await soon(p, () => document.querySelector('#list').checkVisibility()));
    await p.fill('#find', 'where do my documents go');
    ok('search finds', (await p.locator('#found a').count()) > 0, await p.textContent('#found b'));
    await p.fill('#find', 'zebra');
    ok('search is honest', (await p.textContent('#found')).includes('do not guess'));
    await p.fill('#find', 'handwriting');
    await p.click('#found a');
    await p.waitForTimeout(300);
    ok('a hit opens its topic', (await p.locator('#chapters .open').count()) === 1, await p.textContent('#title'));
    await p.goBack();
    ok('back goes to the list', await p.isVisible('#list'));
    await p.click('#nav a[href="#write"]');
    await p.waitForTimeout(900);
    ok('back to the walk', (await at(p)) === 3 && (await p.isHidden('#book')));
    await p.close();
  },
  // What a search engine reads: every page of the sitemap, without a script
  async plain() {
    const map = readFileSync(new URL('dist/sitemap.xml', import.meta.url), 'utf8'), all = [...map.matchAll(/<loc>([^<]+)/g)].map((m) => m[1]);
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } }), p = await context.newPage(), wrong = [], titles = new Set(), links = new Set();
    for (const loc of all) {
      const path = loc.slice(all[0].length);
      await p.setViewportSize({ width: 1280, height: 800 });
      const r = await p.goto(url + path);
      const see = await p.evaluate(() => {
        const get = (s, k) => document.querySelector(s)?.getAttribute(k) ?? '';
        return { title: document.title, about: get('meta[name=description]', 'content'), canonical: get('link[rel=canonical]', 'href'), image: get('meta[property="og:image"]', 'content'), json: document.querySelector('script[type="application/ld+json"]')?.textContent, h1: document.querySelectorAll('main h1').length, links: [...document.querySelectorAll('a[href]')].map((a) => a.href), wide: document.documentElement.scrollWidth > innerWidth };
      });
      const no = (what) => wrong.push(`${path || 'home'}: ${what}`);
      if (!r.ok()) no(r.status());
      if (titles.has(see.title) || !see.title) no('title');
      titles.add(see.title);
      if (see.about.length < 40 || see.about.length > 160) no(`${see.about.length} letters about it`);
      if (see.canonical !== loc) no('canonical');
      if (see.image !== `${all[0]}share.jpg`) no('picture');
      if (!JSON.parse(see.json)['@context']) no('data');
      if (see.h1 !== 1) no(`${see.h1} h1`);
      if (path) {
        see.links.filter((l) => l.startsWith(url)).forEach((l) => links.add(l));
        await p.setViewportSize({ width: 360, height: 740 });
        if (see.wide || (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))) no('wide');
      }
    }
    for (const l of links) {
      const [page, hash] = l.split('#'), r = await p.request.get(page), body = await r.text();
      if (!r.ok() || (hash?.startsWith('guide-') && page !== url && !body.includes(`id="${hash}"`))) wrong.push(`dead link ${l}`);
    }
    ok(`${all.length} pages for search engines, ${links.size} links`, all.length > 26 && !wrong.length, wrong.join(', '));
    await context.close();
  },
  async topics() {
    const p = await open(1440, 860, {}, '#guide');
    const ids = await p.$$eval('#chapters article', (l) => l.map((a) => a.id)), wrong = [];
    for (const id of ids) {
      await p.evaluate((h) => (location.hash = h), id);
      await p.waitForTimeout(60);
      wrong.push(...(await p.evaluate(async (id) => {
        const o = [], q = (s) => [...document.querySelectorAll(s)], now = q('#topics [aria-current]');
        if (now.length !== 1 || now[0].hash !== `#${id}`) o.push('mark');
        if (!now[0]?.checkVisibility()) o.push('closed group');
        if (!(await document.querySelector('#art').decode().then(() => true, () => false))) o.push('art');
        const t = document.querySelector('#title').getBoundingClientRect(), a = document.querySelector('#art').getBoundingClientRect(), nav = document.querySelector('#nav').getBoundingClientRect();
        if (t.top < nav.bottom || t.right > a.left) o.push('title');
        if (document.documentElement.scrollWidth > innerWidth) o.push('wide');
        for (const l of q('#chapters .open a[href^="#"]')) if (!document.getElementById(l.hash.slice(1)) && !['#brand', '#film', '#news', '#contact'].includes(l.hash)) o.push(`dead link ${l.hash}`);
        return o.map((x) => `${id}: ${x}`);
      }, id)));
    }
    ok(`${ids.length} topics, each marked, no dead link`, ids.length > 25 && !wrong.length, wrong.join(', '));
    await p.click('#turn a.before');
    ok('the topic before', (await p.evaluate(() => location.hash.slice(1))) === ids.at(-2));
    await p.evaluate(() => (location.hash = 'guide-workspaces'));
    await p.waitForTimeout(700);
    await shot(p, 'topic');
    await p.evaluate(() => (location.hash = 'guide-tests'));
    await p.waitForTimeout(500);
    const y = () => p.evaluate(() => document.querySelector('#perch').getBoundingClientRect().top - document.querySelector('#topics').getBoundingClientRect().top);
    const before = await y();
    await p.click('#topics .parts a >> nth=2');
    await p.waitForTimeout(700);
    ok('the cat walks to the part', (await y()) > before + 40, await p.evaluate(() => location.hash));
    await shot(p, 'part');
    await p.close();
    const d = await open(1440, 860, {}, '#guide-how/the-idea');
    ok('a part has its own address', (await d.textContent('#title')) === 'How it works');
    await d.close();
  },
  async phone() {
    const p = await open(360, 740, { hasTouch: true }, '#guide-sources');
    ok('a link starts at the title', await p.evaluate(() => scrollY === 0));
    ok('no empty line in the guide', !(await p.evaluate(() => [...document.querySelectorAll('#chapters li')].filter((l) => /\.$/.test(l.textContent.trim()) && l.querySelector('strong')?.textContent.trim() === l.textContent.trim()).map((l) => l.textContent).join())));
    ok('the list is closed', await p.isHidden('#topics'), await p.textContent('#where'));
    await shot(p, 'phone-topic');
    await p.click('#where');
    ok('the list opens', await p.isVisible('#topics'));
    await p.waitForTimeout(600);
    await shot(p, 'phone-list');
    await p.click('#topics a[href="#guide-scans"]');
    await p.waitForTimeout(200);
    ok('it closes on a choice', (await p.isHidden('#topics')) && (await p.textContent('#title')) === 'Scans and handwriting');
    await p.evaluate(() => (location.hash = 'guide-tests'));
    await p.waitForTimeout(200);
    ok('no name is broken in a table', await p.evaluate(() => [...document.querySelectorAll('.open td code')].every((c) => c.getClientRects().length === 1)));
    await p.evaluate(() => document.querySelector('#chapters .open .scroll').scrollIntoView({ block: 'center' }));
    await shot(p, 'phone-table');
    await p.click('#where');
    await p.evaluate(() => scrollBy(0, 200));
    await p.waitForTimeout(200);
    ok('the bar stays when the list is open', await p.evaluate(() => { const r = document.querySelector('#where').getBoundingClientRect(); return r.top >= 50 && r.height <= 53 && !!document.elementFromPoint(100, r.top + 20).closest('#where'); }));
    const wide = [];
    for (const h of ['guide', 'guide-tests', 'guide-settings', 'guide-build', 'brand', 'film', 'news', 'contact']) {
      await p.evaluate((x) => (location.hash = x), h);
      await p.waitForTimeout(250);
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wide.push(h);
      if (await p.evaluate(() => { const l = [...document.querySelectorAll('#nav a')].filter((x) => x.checkVisibility()).map((x) => x.getBoundingClientRect()), t = document.createRange(); t.selectNodeContents(document.querySelector('#title')); return l.at(-1).right > innerWidth - 20 || l.some((r, i) => i && r.left - l[i - 1].right < 8) || (document.querySelector('#lie').checkVisibility() && [...t.getClientRects()].some((r) => r.right > document.querySelector('#lie path').getBoundingClientRect().left)); })) wide.push(`${h}: the menu or the title`);
      if (h === 'guide' || h === 'film') await shot(p, `phone-${h}`);
    }
    ok('nothing is cut at 360', !wide.length, wide.join());
    await p.close();
  },
  async pages() {
    const p = await open(1440, 860, {}, '#guide');
    await p.waitForTimeout(600);
    await shot(p, 'guide');
    await p.click('#nav a[href="#brand"]');
    await p.fill('#pull', '100');
    await p.dispatchEvent('#pull', 'input');
    ok('the logo folds to its eyes', (await p.textContent('#logot')) === 'Then only the eyes.');
    ok('all icons', (await p.locator('#icons svg').count()) > 80, await p.locator('#icons svg').count());
    await p.click('#nav a[href="#film"]');
    await p.waitForTimeout(300);
    ok('the film is whole in the window', await p.evaluate(() => { const r = document.querySelector('#screen').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }));
    await shot(p, 'film');
    await p.evaluate(() => (document.querySelector('#movie').muted = true));
    await p.click('#start');
    await p.waitForTimeout(900);
    const long = await p.evaluate(() => { const m = document.querySelector('#movie'); return m.currentTime > 0.2 && m.duration; });
    ok('the film plays', long > 60 && long < 100, long);
    await p.click('#nav a[href="#guide"]');
    ok('the film stops when you go', await soon(p, () => document.querySelector('#movie').paused));
    await p.close();
  },
  // The film has a player of its own: the cat on the line
  async player() {
    const p = await open(1440, 860, {}, '#film'), film = (f) => p.evaluate(`(() => { const m = document.querySelector('#movie'); return ${f}; })()`), label = (s) => p.getAttribute(s, 'aria-label');
    await film('(m.muted = true)');
    ok('no player of the browser', !(await film('m.controls')) && (await label('#pp')) === 'Play');
    await p.click('#start');
    ok('it plays', await soon(p, () => document.querySelector('#movie').currentTime > 0.3) && (await label('#pp')) === 'Pause');
    await p.mouse.click(600, 400);
    ok('a click on the picture stops it', await film('m.paused'));
    const r = await p.locator('#seek').boundingBox(), y = r.y + r.height / 2, spot = async () => r.x + 22 + (r.width - 44) * (await film('m.currentTime / m.duration'));
    await p.mouse.move(await spot(), y);
    await p.mouse.down();
    await p.mouse.move(r.x + r.width * 0.3, y, { steps: 6 });
    await p.mouse.move(r.x + r.width * 0.5, y, { steps: 6 });
    await p.mouse.up();
    ok('pull the cat, and the film follows', await soon(p, () => { const m = document.querySelector('#movie'); return !m.seeking && Math.abs(m.currentTime / m.duration - 0.5) < 0.01; }), await film('[m.currentTime.toFixed(1), m.seeking ? "still looking for the place" : "there", m.readyState].join()'));
    ok('it was still, so it stays still', await film('m.paused'));
    ok('the words name the story', (await p.textContent('#say')).startsWith('Sam slept through the lecture.0:40'), await p.textContent('#say'));
    await p.mouse.move(10, 10);
    await p.click('[data-from="21.8"]');
    ok('the page goes to the film', await soon(p, () => scrollY === 0));
    ok('a story starts at its place', await soon(p, () => { const m = document.querySelector('#movie'); return !m.paused && m.currentTime > 21.8 && m.currentTime < 26; }) && (await p.evaluate(() => getComputedStyle(document.querySelector('#screen')).getPropertyValue('--field'))) === '#b7dcc3');
    await p.focus('#pp');
    await p.keyboard.press('Space');
    const t = await film('m.currentTime');
    await p.keyboard.press('ArrowRight');
    ok('keys: space stops, an arrow goes 5 seconds', await soon(p, (t) => { const m = document.querySelector('#movie'); return m.paused && Math.abs(m.currentTime - t - 5) < 0.2; }, t));
    await p.keyboard.press('m');
    ok('keys: sound', await soon(p, () => !document.querySelector('#movie').muted && document.querySelector('#mute').ariaLabel === 'Sound off'));
    await film('(m.muted = true)');
    await film('(m.currentTime = 81.3)');
    await p.click('#pp');
    ok('at the end you can play it again', await soon(p, () => document.querySelector('#pp').ariaLabel === 'Play again'));
    await p.click('#pp');
    ok('and it starts at the start', await soon(p, () => { const m = document.querySelector('#movie'); return !m.paused && m.currentTime < 3; }));
    await p.click('#full');
    ok('the whole screen', await soon(p, () => document.fullscreenElement?.id === 'screen' && document.querySelector('#movie').clientWidth === innerWidth));
    await p.click('#full');
    ok('and back', await soon(p, () => !document.fullscreenElement));
    // No name is cut
    const cut = await p.evaluate(() => { const b = document.querySelector('#scene'); return ['Grandma never wrote a recipe.', 'Sam slept through the lecture.'].filter((n) => { const c = b.cloneNode(); c.textContent = n; b.after(c); const bad = c.scrollWidth > c.clientWidth; c.remove(); return bad; }); });
    ok('every name fits', !cut.length, cut.join());
    await p.close();
    const q = await open(360, 740, { hasTouch: true }, '#film');
    ok('the player fits a phone', await q.evaluate(() => [...document.querySelectorAll('#bar button, #rail, #say')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 40; }) && document.documentElement.scrollWidth <= innerWidth));
    await q.close();
  },
  async get() {
    const p = await open(1440, 860);
    await p.click('#nav a[href="#get"]');
    await p.waitForTimeout(2600);
    const { version, file } = JSON.parse(readFileSync(new URL('release.json', import.meta.url)));
    const to = await p.getAttribute('#take', 'href');
    ok('the big button gives the file, or the code while there is none', version ? to.endsWith(`/v${version}/${file}`) : to.endsWith('/anukri'), to);
    await p.click('#get a[href="#news"]');
    ok('What is up opens', await soon(p, () => document.querySelector('#title').textContent === 'What is up.' && document.querySelector('#now').checkVisibility()));
    await p.click('#nav a[href="#contact"]');
    ok('Contact opens', await soon(p, () => document.querySelector('a[href="mailto:support@anukri.com"]').checkVisibility()));
    await p.close();
    for (const [w, h] of [[1440, 860], [1280, 600], [844, 390], [390, 780], [360, 640]]) {
      const q = await open(w, h);
      await go(q, 5, 1500);
      const box = await q.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect(), side = r('#get .side'), nav = r('#nav'), t = r('#get .big');
        return side.right <= innerWidth && side.bottom <= nav.top + 1 && side.top >= 0 && !(side.left < t.right && side.top < t.bottom - 6);
      });
      await shot(q, `get-${w}`);
      ok(`the last page fits at ${w}x${h}`, box);
      await q.close();
    }
  },
  async keys() {
    const p = await open(1280, 720);
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(1500);
    }
    ok('arrow keys', (await at(p)) === 3);
    await p.keyboard.press('Tab');
    ok('Tab stays in the window', await p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0; }));
    await p.evaluate(() => (location.hash = 'guide-chat'));
    await p.focus('#topics summary');
    await p.keyboard.press('Enter');
    ok('the list works with keys', await p.isVisible('#topics a[href="#guide-begin"]'));
    await p.close();
  },
  async still() {
    const p = await open(1440, 860, { reducedMotion: 'reduce' });
    for (const i of [0, 1, 4, 5]) await go(p, i, 250);
    ok('less motion', (await at(p)) === 5);
    await p.close();
  },
  async speed() {
    const p = await open(1440, 860);
    const f = await p.evaluate(() => new Promise((done) => {
      let n = 0;
      const t = performance.now(), step = () => {
        n++;
        const s = (performance.now() - t) / 5000;
        scrollTo({ top: s * 7.5 * innerHeight, behavior: 'instant' });
        if (s < 1) requestAnimationFrame(step);
        else done(n / 5);
      };
      step();
    }));
    ok('speed', f > 50, `${f} pictures a second`);
    // The average hides a stutter, so each slow walk from stop to stop is looked at alone
    for (let i = 0; i < 5; i++) {
      const slow = await p.evaluate((i) => new Promise((done) => {
        const took = [], start = performance.now();
        let last = start;
        const step = (now) => {
          took.push(now - last);
          last = now;
          const s = (now - start) / 1500;
          scrollTo({ top: (i + Math.min(1, s)) * 1.5 * innerHeight, behavior: 'instant' });
          if (s < 1) requestAnimationFrame(step);
          else done(took.slice(1).sort((a, b) => a - b)[Math.floor(took.length * 0.95) - 1]);
        };
        requestAnimationFrame(step);
      }), i);
      ok(`no stutter from stop ${i} to ${i + 1}`, slow < 25, `${slow.toFixed(0)} ms`);
    }
    await p.close();
  },
  async end() {
    // The tail winds in bit by bit: just before the end it looks as it does at the end
    const p = await open(1440, 860), edges = [];
    for (const i of [4.75, 4.83, 5]) {
      await go(p, i);
      const edge = () => p.evaluate(() => {
        const c = document.querySelector('#ink'), k = c.width / innerWidth, y = innerHeight - 104;
        const row = c.getContext('2d').getImageData(0, y * k, c.width, 1).data;
        return Math.round(row.findLastIndex((v, n) => n % 4 === 3 && v > 128) / 4 / k);
      });
      // On a busy computer the cat arrives later, so wait until it stands still
      let now = await edge();
      for (let was = -1, n = 0; now !== was && n < 30; n++) {
        was = now;
        await p.waitForTimeout(250);
        now = await edge();
      }
      edges.push(now);
    }
    ok('the tail does not jump at the end', Math.max(...edges) - Math.min(...edges) < 20, edges.join(', '));
    await p.close();
  },
  async words() {
    const files = ['index.html', ...readdirSync(new URL('assets/', root)).filter((f) => /\.(js|css)$/.test(f)).map((f) => `assets/${f}`)];
    const text = files.map((f) => readFileSync(new URL(f, root), 'utf8')).join('');
    ok('no long dashes', !/[\u2013\u2014]/.test(text), text.match(/.{30}[\u2013\u2014].{20}/)?.[0] ?? '');
    ok('no private folder', !/C:\\+Users/i.test(text));
    ok('the film is small enough', statSync(new URL('film/anukri-film.mp4', root)).size < 15e6);
  },
};

// No words over each other and none outside the window, at each stop
for (const [w, h] of [[1280, 720], [1920, 1080], [1024, 768], [1366, 640], [700, 900], [390, 780], [360, 640], [844, 390]]) {
  TESTS[`size ${w}x${h}`] = async () => {
    const p = await open(w, h), out = [];
    for (let i = 0; i < 6; i++) {
      await go(p, i, 1500);
      out.push(...(await p.evaluate((i) => {
        const stop = document.querySelectorAll('.stop')[i], o = [], nav = document.querySelector('#nav').getBoundingClientRect().top;
        const boxes = [...stop.querySelectorAll('.big,.mid,.low,.side,.sheet,#paper')].filter((e) => e.offsetWidth).map((e) => {
          const words = document.createRange(), x = e.getBoundingClientRect();
          words.selectNodeContents(e);
          const r = e.matches('.sheet,#paper') ? x : words.getBoundingClientRect();
          return { n: e.className || e.id, l: r.left, r: r.right, t: x.top, b: x.bottom };
        });
        for (const e of boxes) if (e.l < -1 || e.r > innerWidth + 1 || e.t < -1 || e.b > nav + 1) o.push(`${stop.id} ${e.n} out`);
        boxes.forEach((a, k) => boxes.slice(k + 1).forEach((c) => {
          if (Math.min(a.r, c.r) - Math.max(a.l, c.l) > 3 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 6) o.push(`${stop.id} ${a.n}/${c.n}`);
        }));
        if (document.documentElement.scrollWidth > innerWidth) o.push(`${stop.id} wide`);
        return o;
      }, i)));
      if (w === 1280 || w === 390) await shot(p, `stop-${w}-${i}`);
    }
    ok(`${w}x${h}`, !out.length, out.join(', '));
    await p.close();
  };
}

const want = process.argv[2];
const run = Object.entries(TESTS).filter(([name]) => !want || name.includes(want));
// Speed is measured alone, so the other pages do not slow it down
const one = ([name, test]) => test().catch((e) => ok(name, false, e.message.split('\n')[0]));
await Promise.all(run.filter(([n]) => n !== 'speed').map(one));
for (const t of run.filter(([n]) => n === 'speed')) await one(t);
await browser.close();
await new Promise((r) => server.httpServer.close(r));
console.log(bad ? `${bad} BAD` : 'ALL OK');
process.exit(bad ? 1 : 0);
