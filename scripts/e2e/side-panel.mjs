// The overview, the tabs and Share (T11.49), in the real app, with a pretend model.
//
//   python scripts/e2e/make-long-work.py <fixtures folder>
//   ANUKRI_DATA_DIR=<a test folder> npm run app:debug
//   node scripts/e2e/side-panel.mjs <fixtures folder> <pictures folder>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const [FIX, OUT] = process.argv.slice(2);
if (!FIX || !OUT) {
  console.error('usage: node scripts/e2e/side-panel.mjs <fixtures folder> <pictures folder>');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });
const FILE = 'Handbook Standard HS 0251.pdf';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`);
};

// ── the model: a plan, three pages, a draft, the answer ───────────────────
const plan = (done) => ['Read the standard', 'Write the list', 'Check it'].map((text, i) => ({ text, status: i < done ? 'done' : i === done ? 'doing' : 'todo' }));
const STEPS = [
  ['set_tasks', { tasks: plan(0) }],
  ['read_document', { file: FILE, from_page: 1 }],
  ['read_document', { file: FILE, from_page: 5 }],
  ['read_document', { file: FILE, from_page: 9 }],
  ['set_tasks', { tasks: plan(1) }],
  ['write_draft', { title: 'List of rules', kind: 'document', content: '# List of rules\n\nThe standard has 24 rules, and the first clause is on page 1 [1].', change: 'First draft' }],
];
const slow = 1000;
const text = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join(''));
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', async () => {
    const json = (v) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
    if (req.url.endsWith('/v1/models')) return json({ data: [{ id: 'stand-in', max_model_len: 32768 }, { id: 'qwen3-embedding:0.6b' }] });
    if (req.url.endsWith('/v1/embeddings')) return json({ data: [JSON.parse(raw).input].flat().map((t, index) => ({ index, embedding: Array.from({ length: 1024 }, (_, i) => Math.sin(i + t.length)) })) });
    if (!req.url.endsWith('/v1/chat/completions')) return res.writeHead(404).end();
    const body = JSON.parse(raw);
    if (!body.stream) return json({ choices: [{ index: 0, message: { role: 'assistant', content: '(none)' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 1 } });
    await new Promise((r) => setTimeout(r, slow));
    const asked = body.messages.map((m) => m.role).lastIndexOf('user');
    const step = text(body.messages[asked]).startsWith('WORK') ? STEPS[body.messages.slice(asked).filter((m) => m.role === 'tool').length] : undefined;
    const delta = step
      ? { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `c${Math.random()}`, type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }] }
      : { role: 'assistant', content: 'The list is ready. It begins with page 1 [1].' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: step ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.ANUKRI_DEBUG_PORT ?? 9223}`);
const pages = () => browser.contexts().flatMap((c) => c.pages()).filter((p) => /localhost:1420/.test(p.url()));
const page = pages()[0];
page.setDefaultTimeout(8000);
const origin = new URL(page.url()).origin;
const mistakes = [];
page.on('console', (m) => m.type() === 'error' && mistakes.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => mistakes.push(String(e).slice(0, 200)));
const call = (c, a = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const shot = async (name) => {
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
};
const over = page.locator('[data-overview]');
const pane = page.locator('[data-pane]');
const tab = (name) => pane.getByRole('tab', { name, exact: true });
const front = pane.locator('[role=tab][aria-selected=true]');
const names = () => pane.locator('[role=tab]').evaluateAll((all) => all.map((t) => t.title).join());
const button = (name) => page.getByRole('button', { name });
const gone = (l) => l.waitFor({ state: 'detached' }).then(() => true, () => false);
const there = (l) => l.first().waitFor().then(() => true, () => false);
const turns = async (f, want) => {
  let got;
  for (let i = 0; i < 40; i++) {
    got = await f();
    if (typeof want === 'function' ? want(got) : got === want) return true;
    await page.waitForTimeout(100);
  }
  console.log('        got', got);
  return false;
};
const old = Object.fromEntries((await call('get_settings').catch(() => [])).map?.((s) => [s.key, s.value]) ?? []);
const PLACES = 'Expand|Make small again';

try {
  for (const [key, value] of Object.entries({ ollama_host: `http://127.0.0.1:${server.address().port}`, default_model: 'stand-in', first_start_done: 'true', ask_name: 'false', auto_remember: 'false', look_for_updates: 'false', theme: 'system' })) await call('set_setting', { key, value });
  const project = await call('create_project', { input: { name: 'E2E tabs' } });
  const bytes = fs.readFileSync(path.join(FIX, FILE));
  const objectId = await call('store_object', { data: Array.from(bytes) });
  await call('create_project_file', { input: { project_id: project.id, name: FILE, ext: 'pdf', size: bytes.length, object_id: objectId } });
  await call('index_document', { objectId, name: FILE, owner: project.id });
  const chat = await call('create_session', { input: { title: 'Rules of the standard', model_id: 'stand-in', project_id: project.id } });
  await page.evaluate(() => localStorage.removeItem('panel-widths'));
  await page.emulateMedia({ colorScheme: 'light' });
  // A pretend size. The page can be larger than the window on the screen, which then cuts it off: that is no fault of the app.
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto(`${origin}/chat/${chat.id}`);
  await page.reload();
  await page.getByRole('textbox', { name: 'Message' }).waitFor();

  // A chat with nothing in it, in a workspace
  check('the tabs do not open by themselves', (await pane.count()) === 0);
  check('the workspace is on top of the overview', (await there(over)) && /^E2E tabs[\s\S]*Instructions[\s\S]*Notes/.test(await over.innerText()), await over.innerText().catch(() => ''));
  await button(/^Show the tabs/).click();
  check('the first click shows the New tab page', (await there(tab('New tab'))) && (await there(pane.getByText('nothing to open yet'))));
  check('its search has the cursor', await turns(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Search this chat'));
  check('and the overview makes room for it', await gone(over));
  await shot('1-empty');
  await front.getByRole('button', { name: 'Close New tab' }).click();
  check('closing the last tab closes the tabs, and the overview is back', (await gone(pane)) && (await there(over)));

  // While it works
  await page.getByRole('textbox', { name: 'Message' }).fill('WORK Make a list of the rules.');
  await button('Send message').click();
  const doc = over.locator('[data-slot=doc]');
  check('while it works, the overview shows the document', await there(doc));
  check('with the part that is read now', await there(doc.locator('i[data-now]')));
  check('and the plan', await there(over.getByText('Write the list')));
  await shot('2-working');
  await button(/^Hide the overview/).click();
  const line = page.locator('button[title="Show the overview"]');
  check('hidden, one thin line stands above the box', (await gone(over)) && (await there(line)), await line.innerText().catch(() => ''));
  await shot('3-line');
  await line.click();
  check('a click on it brings the overview', await there(over));
  for (let i = 0; i < 100 && (await call('active_runs')).length > 0; i++) await page.waitForTimeout(200);
  const made = over.getByRole('button', { name: /List of rules/ });
  check('a new draft does not cover the page. It is marked as new', (await there(made.getByRole('img', { name: 'New' }))) && (await pane.count()) === 0);
  check('the thin line goes with the work', await gone(line));
  await shot('4-done');

  // The plan is the person's too
  await over.getByRole('checkbox', { name: 'Mark "Write the list" as done' }).click();
  await over.getByRole('textbox', { name: 'Add a step' }).fill('Send it');
  await page.keyboard.press('Enter');
  const plans = async () => (await call('get_tasks', { sessionId: chat.id })).map((t) => `${t.text}:${t.status}`).join();
  check('the plan is changed and saved', await turns(plans, 'Read the standard:done,Write the list:done,Check it:todo,Send it:todo'));
  for (const s of ['Check it', 'Send it']) await over.getByRole('checkbox', { name: `Mark "${s}" as done` }).click();
  const folded = over.getByRole('button', { name: /^Plan/ });
  check('a finished plan is one line', (await there(folded)) && (await over.getByText('Send it').count()) === 0);
  await folded.click();
  check('that opens', await there(over.getByText('Send it')));

  // Tabs
  await made.click();
  check('an output opens in a tab', (await there(tab('List of rules'))) && (await there(pane.getByText('The standard has 24 rules'))));
  check('and is not new any more', await turns(() => pane.getByRole('img', { name: 'New' }).count(), 0));
  await shot('5-draft');
  await pane.locator('[data-cite]').first().click();
  const under = pane.locator('section[aria-label="Source"]');
  check('a source in a draft opens under the draft', (await there(under.locator('mark'))) && (await turns(names, 'List of rules')) && (await pane.getByText('The standard has 24 rules').isVisible()));
  await shot('5-draft-source');
  await page.locator('main').press('Escape');
  check('and Esc closes only that', (await gone(under)) && (await names()) === 'List of rules');
  await pane.getByRole('button', { name: 'Open something' }).click();
  await shot('6-open-menu');
  await page.getByRole('menuitem', { name: /^Graph/ }).click();
  check('the menu opens a second tab', await turns(names, 'List of rules,Graph'));
  await page.keyboard.press('Control+Shift+N');
  check('and so do the keys', await turns(names, 'List of rules,Graph,Work notes'));
  check('an empty one says what comes there', await there(pane.getByText('No work notes yet.')));
  await tab('Graph').dragTo(tab('List of rules'));
  check('a tab can be dragged', await turns(names, 'Graph,List of rules,Work notes'));
  await front.focus();
  await page.keyboard.press('ArrowLeft');
  check('the arrow keys move between the tabs', (await front.getAttribute('title')) !== 'Graph' && (await turns(() => page.evaluate(() => document.activeElement.getAttribute('role')), 'tab')));
  await tab('Work notes').click({ button: 'middle' });
  check('a middle click closes one', await turns(names, 'Graph,List of rules'));
  await page.keyboard.press('Control+t');
  await pane.getByRole('textbox', { name: 'Search this chat' }).fill('rules');
  check('the search finds the draft', await there(pane.locator('mark', { hasText: 'rules' })));
  await shot('7-search');
  await page.keyboard.press('Enter');
  check('Enter opens the first', await turns(() => front.getAttribute('title'), 'List of rules'));

  // The proof
  await page.locator('main [data-cite]').first().click();
  check('a source opens its document in a tab', await turns(() => front.getAttribute('title'), FILE));
  const marked = () => page.evaluate(() => [...(CSS.highlights.get('claim') ?? [])].map(String).join());
  check('and its words are marked, on the screen', (await turns(marked, (t) => t.length > 0)) && (await page.evaluate(() => {
    const [r] = CSS.highlights.get('claim');
    const [a, b] = [r.getBoundingClientRect(), document.querySelector('[data-pane]').getBoundingClientRect()];
    return a.top > b.top && a.bottom < b.bottom + 4 && a.height > 0;
  })));
  await shot('8-source');
  await pane.getByRole('radio', { name: 'Pages' }).click();
  check('the same document as its pages', await there(pane.locator('[data-page="1"] img')));
  check('the strip says which page this is', await there(pane.getByText(/^Page \d+ of 112$/)));
  await pane.locator('.page-strip').click({ position: { x: 100, y: 3 } });
  check('a click on the strip goes to that page', await turns(() => pane.getByText(/^Page \d+ of 112$/).innerText(), (t) => Number(t.split(' ')[1]) > 10));
  await shot('9-pages');
  await page.locator('main').press('Escape');
  check('Esc closes it, and the tab before it is back', await turns(names, (n) => !n.includes(FILE)));

  // The places
  const arrows = pane.getByRole('button', { name: new RegExp(PLACES) }).last();
  const box = async (l) => l.evaluate((e) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect()));
  await arrows.hover();
  const menu = page.getByRole('menu', { name: 'Where the tabs stand' });
  check('the menu opens when the mouse rests on the arrows', await there(menu));
  await shot('10-place-menu');
  const place = async (name) => {
    if (!(await menu.count())) await arrows.click({ button: 'right' });
    await menu.getByRole('menuitemradio', { name }).click();
    await page.waitForTimeout(600);
    return [await box(page.locator('main')), await box(pane)];
  };
  for (const [name, ok] of [['Left', (m, p) => p.right <= m.left], ['Top', (m, p) => p.bottom <= m.top], ['Bottom', (m, p) => m.bottom <= p.top], ['Right', (m, p) => m.right <= p.left]]) {
    const [m, p] = await place(name);
    check(`the tabs go to the ${name.toLowerCase()}`, ok(m, p), JSON.stringify([m, p]));
    await shot(`11-${name.toLowerCase()}`);
  }
  await page.mouse.move(400, 400);
  await gone(menu);
  const before = await box(pane);
  const grip = await box(page.locator('[data-grip]'));
  await page.mouse.move((grip.left + grip.right) / 2, 400);
  await page.mouse.down();
  await page.mouse.move((grip.left + grip.right) / 2 - 80, 400, { steps: 4 });
  await page.mouse.up();
  check('the line can be dragged', Math.abs(before.left - (await box(pane)).left - 80) < 4, `${before.left} ${(await box(pane)).left}`);
  await page.locator('[data-grip]').dblclick();
  check('and a double click sets it back', Math.abs((await box(pane)).left - before.left) < 2);
  await page.keyboard.press('Control+Shift+Backslash');
  check('the keys make the tabs large', await turns(() => page.locator('main').isVisible(), false));
  await page.keyboard.press('Escape');
  check('Esc makes them small again', await turns(() => page.locator('main').isVisible(), true));

  // No hole, nothing on top of each other, nothing outside: in every place and size
  const parts = async (w, h) => page.evaluate(([w, h]) => {
    const all = ['[data-slot=sidebar-inner]', 'main', '[data-pane]', '[data-overview]'].map((q) => document.querySelector(q)).filter((e) => e && e.offsetWidth).map((e) => e.getBoundingClientRect());
    const inside = (x, y) => all.some((q) => x >= q.left - 9 && x <= q.right + 9 && y >= q.top - 9 && y <= q.bottom + 9);
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 20; j++) if (!inside(9 + ((w - 18) * i) / 40, 41 + ((h - 50) * j) / 20)) return `hole at ${i}, ${j}`;
    if (all.some((a, i) => all.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1))) return 'overlap';
    if (all.some((q) => q.right > w + 1 || q.bottom > h + 1)) return 'outside';
    const wide = [...document.querySelectorAll('main, [data-pane], [data-overview]')].find((e) => e.scrollWidth > e.clientWidth + 1);
    if (wide) return `${wide.tagName} is cut`;
    const chat = document.querySelector('main');
    const r = chat.getBoundingClientRect();
    const out = r.width && [...chat.querySelectorAll('button')].find((b) => b.offsetWidth && (b.getBoundingClientRect().right > r.right || b.getBoundingClientRect().left < r.left));
    return out ? `${out.getAttribute('aria-label') ?? out.innerText} sticks out` : '';
  }, [w, h]);
  const bad = [];
  let states = 0;
  await page.addStyleTag({ content: '::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*), * { animation-duration: 0s !important; transition-duration: 0s !important; }' });
  for (const [w, h] of [[900, 600], [1100, 700], [1440, 860], [2200, 1200]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const at of ['Left', 'Right', 'Top', 'Bottom'])
      for (const how of ['tabs', 'overview', 'large']) {
        if (how === 'tabs') await place(at);
        if (how === 'overview') await page.keyboard.press('Control+Shift+O');
        if (how === 'large') await page.keyboard.press('Control+Shift+Backslash');
        await page.waitForTimeout(150);
        const wrong = await parts(w, h);
        states++;
        if (wrong) {
          bad.push(`${w}x${h} ${at} ${how}: ${wrong}`);
          await shot(`bad-${bad.length}`);
        }
        // Back to the tabs alone
        if (how === 'overview') await page.keyboard.press('Control+Shift+O');
        if (how === 'large') await page.keyboard.press('Control+Shift+Backslash');
        await page.waitForTimeout(150);
        if (!(await pane.count())) await button(/^Show the tabs/).click();
      }
  }
  check(`the page is filled in ${states} states`, bad.length === 0, bad.join('\n        '));
  await page.setViewportSize({ width: 900, height: 600 });
  await place('Bottom');
  await shot('12-small-bottom');
  await page.emulateMedia({ colorScheme: 'dark' });
  await place('Right');
  await shot('13-small-dark');
  check('in the smallest window the open tab is not cut', await front.evaluate((t) => {
    const [a, b] = [t.getBoundingClientRect(), t.parentElement.getBoundingClientRect()];
    return a.left >= b.left - 1 && a.right <= b.right + 1;
  }));
  await page.setViewportSize({ width: 1700, height: 940 });
  if (!(await over.count())) await button(/^Show the overview/).click();
  check('a wide window shows the tabs and the overview', (await there(over)) && (await there(pane)));
  await shot('14-wide-dark');
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.emulateMedia({ colorScheme: 'light' });

  // Share
  const share = page.locator('main').getByRole('button', { name: 'Share', exact: true });
  await share.click();
  await shot('15-share');
  check('Share offers four ways', (await page.getByRole('menuitem').allInnerTexts()).map((t) => t.split('\n')[0]).join() === 'Copy,Word document,PDF,Markdown', (await page.getByRole('menuitem').allInnerTexts()).join());
  await page.getByRole('menuitemradio', { name: 'Whole chat' }).click();
  // A pretend clipboard: the one of the person stays as it is.
  await page.evaluate(() => {
    navigator.clipboard.write = async ([item]) => void (window.board = item);
  });
  await page.getByRole('menuitem', { name: /^Copy/ }).click();
  const copied = () => page.evaluate(async () => (window.board ? (await Promise.all(window.board.types.map(async (t) => (await window.board.getType(t)).text()))).join('\n') : ''));
  check('the whole chat is copied, with the question and its sources', await turns(copied, (t) => /^# /m.test(t) && t.includes('> WORK Make a list') && t.includes('## Sources') && t.includes('<h1>')));
  await tab('List of rules').click();
  await pane.getByRole('button', { name: 'Share this draft' }).click();
  await shot('16-share-draft');
  await page.keyboard.press('Escape');

  // A window of their own
  await arrows.click({ button: 'right' });
  const opens = page.context().waitForEvent('page', { timeout: 15000 }).catch(() => null);
  await menu.getByRole('menuitem', { name: 'Move to new window' }).click();
  await opens;
  await page.waitForTimeout(2500);
  const second = pages().find((p) => p !== page);
  check('the tabs get a window of their own', !!second && (await gone(pane)));
  if (second) {
    second.on('pageerror', (e) => mistakes.push(`second window: ${e}`.slice(0, 200)));
    second.on('console', (m) => m.type() === 'error' && mistakes.push(`second window: ${m.text()}`.slice(0, 200)));
    const there2 = second.locator('[data-pane]');
    check('with the same tabs in it', await turns(() => there2.locator('[role=tab]').evaluateAll((all) => all.map((t) => t.title).join()), (n) => n.includes('List of rules')));
    await second.screenshot({ path: path.join(OUT, '17-own-window.png') });
    await shot('18-main-alone');
    await page.locator('main [data-cite]').first().click();
    check('a source in the chat opens over there', await there(there2.getByRole('tab', { name: FILE })));
    check('and is marked there', await turns(() => second.evaluate(() => CSS.highlights.get('claim')?.size ?? 0), 1));
    await second.waitForTimeout(500);
    await second.screenshot({ path: path.join(OUT, '19-own-source.png') });
    await there2.getByRole('button', { name: `Close ${FILE}` }).click();
    check('what is closed there is closed', await gone(there2.getByRole('tab', { name: FILE })));
    // Typed there, and put back before it is saved
    await there2.getByRole('tab', { name: 'List of rules' }).click();
    await there2.getByRole('button', { name: 'Edit', exact: true }).click();
    await there2.locator('textarea').fill('# List of rules\n\nTyped in the other window.');
    await second.waitForTimeout(300);
    await there2.getByRole('button', { name: 'Put back in the main window' }).click();
    check('put back, the tabs are in the page again', await there(pane));
    check('with the text that was not saved', await turns(() => pane.locator('textarea').inputValue(), (t) => t.includes('Typed in the other window.')));
    check('and the window is gone', await turns(async () => pages().length, 1));
    await pane.getByRole('button', { name: 'Cancel' }).click();
    // Closed with its X
    await arrows.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Move to new window' }).click();
    check('it opens a second time', await turns(async () => pages().length, 2));
    await page.waitForTimeout(1500);
    await pages().find((p) => p !== page).getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => {});
    check('closed with its X, the main window knows it', (await turns(async () => pages().length, 1)) && (await there(button(/^Show the tabs/))));
  }

  // Many files
  const many = await call('create_session', { input: { title: 'Many files', model_id: 'stand-in', project_id: null } });
  const files = [];
  for (let i = 1; i <= 9; i++) {
    const id = await call('store_object', { data: [...Buffer.from(`Note ${i}`)] });
    files.push({ id, objectId: id, name: `Note ${i}.txt`, type: 'text', size: 6 });
  }
  await call('create_message', { input: { session_id: many.id, role: 'user', content: 'Look at these.', model_id: null, parent_id: null, attachments: JSON.stringify(files), sort_order: 0 } });
  await page.goto(`${origin}/chat/${many.id}`);
  await there(over);
  check('of many files, the overview shows four', await turns(() => over.locator('[data-slot=doc]').count(), 4));
  await over.getByRole('button', { name: 'Show all 9' }).click();
  check('and a tab shows all of them', await turns(() => pane.locator('[data-slot=doc]').count(), 9));
  await pane.getByRole('textbox', { name: 'Find a document' }).fill('note 7');
  check('with a search', await turns(() => pane.locator('[data-slot=doc]').count(), 1));
  await shot('19-many-files');
  await pane.locator('[data-slot=doc]').click();
  check('that opens the file', await there(pane.getByText('Note 7', { exact: true })));

  // A chat with nothing to show: the button is there, and the overview only on a click
  for (const [name, to] of [['the start page', '/chat'], ['a chat without files', `/chat/${(await call('create_session', { input: { title: 'Plain', model_id: 'stand-in', project_id: null } })).id}`], ['an incognito chat', '/chat/incognito']]) {
    await page.goto(`${origin}${to}`);
    const show = button(/^Show the overview/);
    check(`${name} has the overview button, and no empty overview`, (await there(show)) && (await over.count()) === 0);
    await show.click();
    check(`${name}: a click opens it, and it says what comes here`, await there(over.getByText('Nothing here yet.')));
    await button(/^Hide the overview/).click();
    check(`${name}: a click closes it`, await gone(over));
  }
  await button(/^Show the overview/).click(); // as it was: the person wants to see it

  // Incognito
  await page.goto(`${origin}/chat`);
  const lights = () => page.evaluate(() => [document.documentElement.classList.contains('dark'), document.documentElement.style.colorScheme].join());
  await page.waitForTimeout(500);
  const lit = await lights();
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const usual = await ground();
  await page.goto(`${origin}/chat/incognito`);
  await page.waitForTimeout(800);
  check('and is a little darker', (await ground()) !== usual, usual);
  check('an incognito chat keeps the theme', (await lights()) === lit, `${lit} -> ${await lights()}`);
  await button(/^Show the tabs/).click();
  await pane.getByRole('button', { name: 'Open something' }).click();
  check('an incognito chat has no Graph', (await there(page.getByRole('menuitem', { name: /^Work notes/ }))) && (await page.getByRole('menuitem', { name: /^Graph/ }).count()) === 0);
  await page.keyboard.press('Escape');

  // Drafts have tabs too, and only one
  await page.goto(`${origin}/drafts`);
  await page.locator('main').getByRole('button', { name: /List of rules/ }).first().click();
  check('a draft in the list opens beside it', (await there(tab('List of rules'))) && (await pane.getByRole('button', { name: 'Open something' }).count()) === 0);
  await shot('20-drafts');

  // The notes of long work, when this data folder has some.
  for (const s of await call('get_sessions')) {
    const w = await call('get_work', { sessionId: s.id });
    if (w.notes.length < 20) continue;
    await page.goto(`${origin}/chat/${s.id}`);
    await page.waitForTimeout(1200);
    check('the overview marks the pages with findings', await there(over.locator('.page-strip [data-mark]')));
    await shot('21-long-overview');
    await page.keyboard.press('Control+Shift+N');
    check('all work notes are listed', await there(pane.getByText(`${w.notes.length} findings`, { exact: false })));
    await shot('22-notes');
    const said = pane.locator('button[title="Click to change"]').first();
    const was = await said.innerText();
    await said.click();
    await pane.getByRole('textbox', { name: 'Change this note' }).fill(`${was} Checked.`);
    await page.keyboard.press('Enter');
    check('a note can be changed', (await there(pane.getByText('(changed by you)'))) && (await turns(async () => (await call('get_work', { sessionId: s.id })).notes.some((n) => n.text.includes(`${was} Checked.`)), true)));
    const now = (await call('get_work', { sessionId: s.id })).notes.find((n) => n.text.includes(`${was} Checked.`));
    if (now) await call('set_work_note', { id: now.id, text: now.text.replace(' Checked.', '') });
    await pane.locator('button[title="Show the page"]').first().click();
    check('its page opens', await there(pane.locator('[data-page]')));
    await shot('23-note-page');
    await page.keyboard.press('Control+t');
    await shot('24-new-tab');
    break;
  }
  check('nothing went wrong in the console', mistakes.length === 0, [...new Set(mistakes)].join('\n        '));
} finally {
  await page.emulateMedia({ colorScheme: null }).catch(() => {});
  for (const key of ['ollama_host', 'default_model', 'theme']) if (old[key]) await call('set_setting', { key, value: old[key] }).catch(() => {});
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All pass');
process.exit(failed ? 1 : 0);
