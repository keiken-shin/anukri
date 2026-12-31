// Long work (T11.31 to T11.37) with a pretend model, so it takes two minutes
// and gives the same result each time. It proves:
//
//   1. a long document is read to its end in a window of 8,192 tokens, and no
//      question to the model is ever larger than the window
//   2. the same with a server that does not say how small its window is
//   3. a new chat of the workspace opens the work notes of the first one
//   4. a model that goes round in circles gets one hint, and then has to answer
//   5. every other end has its card too, and no circle turns after any end
//   6. an answer that came together with a tick in the plan is on the page
//   7. a server that goes away in the middle costs no work
//   8. who is somewhere else in the app sees it at the top right
//
//   python scripts/e2e/make-long-work.py <fixtures folder>
//   ANUKRI_DATA_DIR=<an empty folder> npm run app:debug
//   node scripts/e2e/long-work-ends.mjs <fixtures folder> <screenshots folder>
// It changes the model server in the settings, so use a data folder of its own.

const { chromium } = await import('playwright');
const fs = await import('node:fs');
const path = await import('node:path');
const http = await import('node:http');

const [FIX, SHOTS] = process.argv.slice(2);
if (!FIX || !SHOTS) {
  console.error('usage: node scripts/e2e/long-work-ends.mjs <fixtures folder> <screenshots folder>');
  process.exit(2);
}
fs.mkdirSync(SHOTS, { recursive: true });
const FILE = 'Handbook Standard HS 0251.pdf';
const PAGES = 112;
let failed = 0;
const check = (name, pass, detail = '') => {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !detail ? '' : `\n        ${detail}`}`);
};

// ── the model: what the question starts with says how it behaves ────────────
const WINDOW = 8192;
let says = WINDOW; // What the server tells about its window. 0: nothing.
let next = 1;
let largest = 0;
let refused = 0;
let slow = 0;
let gone = true;
const seen = { hint: 0, lastWithoutTools: false, index: false, noted: new Set() };
const text = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => p.text ?? '').join(''));

function answer(body) {
  const system = text(body.messages[0]);
  const all = body.messages.map(text).join('\n');
  if (system.startsWith('You keep the work notes')) {
    const pages = [...all.matchAll(/^\[(\d+)\] .*?, p\. (\d+)$/gm)];
    pages.forEach((p) => seen.noted.add(Number(p[2])));
    return { content: pages.map((p) => `- Page ${p[2]} has clause ${p[2]} [${p[1]}]`).join('\n') || '(none)' };
  }
  if (system.startsWith('These are work notes')) return { content: 'nothing that helps' };
  const asked = body.messages.filter((m) => m.role === 'user').map(text).find((t) => /^(ALL|SAME|CUT|NOTES|TICK|GONE)/.test(t)) ?? '';
  if (/brought nothing new\. Do not make them again/.test(all)) seen.hint++;
  if (!body.tools?.length) {
    seen.lastWithoutTools = true;
    return { content: 'This is what I have.' };
  }
  const read = (from) => ({ call: { name: 'read_document', arguments: JSON.stringify({ file: FILE, from_page: from }) } });
  if (asked.startsWith('SAME')) return read(1);
  if (asked.startsWith('GONE')) return body.messages.some((m) => m.role === 'tool') && gone ? { gone: true } : gone ? read(1) : { content: 'It works again.' };
  if (asked.startsWith('TICK')) {
    const ticked = body.messages.some((m) => m.role === 'tool');
    return ticked ? { content: 'I gave the full answer above.' } : { content: `The whole table. ${'It has many lines. '.repeat(40)}`, call: { name: 'set_tasks', arguments: JSON.stringify({ tasks: [{ text: 'Answer', status: 'done' }] }) } };
  }
  if (asked.startsWith('CUT')) return { content: 'The answer begins and', end: 'length' };
  if (asked.startsWith('NOTES')) {
    seen.index ||= system.includes('work notes, which read_work_notes opens');
    return body.messages.some((m) => m.role === 'tool') ? { content: 'Done.' } : { call: { name: 'read_work_notes', arguments: JSON.stringify({ chat: 'whole standard' }) } };
  }
  for (const m of body.messages.filter((m) => m.role === 'tool')) {
    const last = /"last":(\d+)/.exec(text(m));
    if (last) next = Math.max(next, Number(last[1]) + 1);
  }
  return next > PAGES ? { content: 'Done. All of it was read [1].' } : read(next);
}

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', async () => {
    const json = (v, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
    if (req.url.endsWith('/v1/models')) return json({ data: [{ id: 'stand-in', ...(says && { max_model_len: says }) }, { id: 'qwen3-embedding:0.6b' }] });
    if (req.url.endsWith('/v1/embeddings')) {
      const texts = [JSON.parse(raw).input].flat();
      return json({ data: texts.map((t, index) => ({ index, embedding: Array.from({ length: 1024 }, (_, i) => Math.sin(i + t.length)) })) });
    }
    if (!req.url.endsWith('/v1/chat/completions')) return json({ error: 'not here' }, 404);
    const body = JSON.parse(raw);
    const tokens = Math.round(JSON.stringify([body.messages, body.tools]).length / 3.2);
    if (tokens > WINDOW) {
      refused++;
      return json({ error: { code: 400, message: 'the request exceeds the available context size, try increasing it', type: 'exceed_context_size_error' } }, 400);
    }
    largest = Math.max(largest, tokens);
    if (slow) await new Promise((r) => setTimeout(r, slow));
    const a = answer(body);
    if (a.gone) return req.socket.destroy(); // As when the server is closed.
    const message = a.call ? { role: 'assistant', content: a.content ?? null, tool_calls: [{ index: 0, id: `c${Math.random()}`, type: 'function', function: a.call }] } : { role: 'assistant', content: a.content };
    const end = a.end ?? (a.call ? 'tool_calls' : 'stop');
    const usage = { prompt_tokens: tokens, completion_tokens: 20 };
    if (!body.stream) return json({ choices: [{ index: 0, message, finish_reason: end }], usage });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: end }], usage })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
page.setDefaultTimeout(15000);
const origin = new URL(page.url()).origin;
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const set = async (settings) => {
  for (const [key, value] of Object.entries(settings)) await call('set_setting', { key, value });
};

let project;
const ask = async (title, question) => {
  const s = await call('create_session', { input: { title, model_id: 'stand-in', project_id: project.id } });
  await page.goto(`${origin}/chat/${s.id}`);
  await page.getByRole('textbox', { name: 'Message' }).fill(question);
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.waitForTimeout(800);
  return s.id;
};
const ended = async (id) => {
  for (let i = 0; i < 600 && (await call('active_runs')).length > 0; i++) await page.waitForTimeout(200);
  await page.waitForTimeout(800);
  return (await call('get_session_runs', { sessionId: id }))[0];
};
const circles = () => page.locator('[role=article] .animate-spin').count();
const toast = page.locator('[data-sonner-toast]', { hasText: 'is not finished' });
const card = () => page.getByText('This answer is not finished');

try {
  await set({ ollama_host: `http://127.0.0.1:${server.address().port}`, default_model: 'stand-in', first_start_done: 'true', ask_name: 'false', auto_remember: 'false', look_for_updates: 'false' });
  project = await call('create_project', { input: { name: 'E2E long work ends' } });
  const bytes = fs.readFileSync(path.join(FIX, FILE));
  const objectId = await call('store_object', { data: Array.from(bytes) });
  await call('create_project_file', { input: { project_id: project.id, name: FILE, ext: 'pdf', size: bytes.length, object_id: objectId } });
  await call('index_document', { objectId, name: FILE, owner: project.id });
  await page.reload();
  await page.getByRole('textbox', { name: 'Message' }).waitFor();

  const pagesRead = async (id) => (await call('get_work', { sessionId: id })).reads[0]?.numbers.length ?? 0;
  const first = await ask('first', 'ALL Read the whole standard.');
  let run = await ended(first);
  check('a long document is read to its end in a small window', run.status === 'done' && (await pagesRead(first)) === PAGES, `${run.status} ${run.error ?? ''}, ${await pagesRead(first)} pages, ${run.steps_used} steps`);
  check('no question was larger than the window', refused === 0, `${refused} were, the largest that passed had ${largest} tokens`);
  const written = (await call('get_work', { sessionId: first })).notes.length;
  check('the pages that went away are in the notes', seen.noted.size > PAGES / 2 && written >= seen.noted.size, `${seen.noted.size} pages, ${written} notes`);
  check('no circle and no card after a good end', (await circles()) === 0 && !(await card().isVisible()));
  await shot('1-done');

  const second = await ask('second', 'NOTES What did we find?');
  run = await ended(second);
  const result = (await call('get_messages', { sessionId: second })).find((m) => m.role === 'tool')?.content ?? '';
  check('a new chat knows of the first one, and opens its notes', seen.index && /Page 1 has clause 1 \[1\]/.test(result), result.slice(0, 300));

  says = 0;
  next = 1;
  await page.reload();
  const silent = await ask('silent', 'ALL Read the whole standard.');
  run = await ended(silent);
  check('the same with a server that says nothing about its window', run.status === 'done' && (await pagesRead(silent)) === PAGES && refused > 0, `${run.status} ${run.error ?? ''}, ${await pagesRead(silent)} pages, refused ${refused}`);
  says = WINDOW;
  await page.reload();

  seen.lastWithoutTools = false;
  const same = await ask('same', 'SAME Look at page 1.');
  run = await ended(same);
  check('a model that goes round in circles is stopped', run.status === 'stuck' && run.steps_used < 20, `${run.status} after ${run.steps_used}`);
  check('it had one hint first, and then had to answer', seen.hint > 0 && seen.lastWithoutTools);
  check('the card says so', (await card().isVisible()) && (await page.getByText('Anukri got stuck and stopped.').isVisible()) && (await circles()) === 0);
  await shot('2-stuck');

  await page.getByRole('button', { name: 'Close this message' }).click();
  await page.reload();
  await page.getByText('Stopped after').waitFor();
  check('a card that was closed stays closed', !(await card().isVisible()));

  await set({ run_step_cap: '4' });
  const capped = await ask('capped', 'SAME Look at page 1.');
  run = await ended(capped);
  check('the safety limit has its card', run.status === 'capped' && (await page.getByText('so Anukri made a stop').isVisible()) && (await circles()) === 0, run.status);
  await shot('3-capped');
  await set({ run_step_cap: '2000' });
  await page.getByRole('button', { name: 'Keep going' }).click();
  await page.waitForTimeout(800);
  await ended(capped);
  check('"Keep going" goes on', (await call('get_messages', { sessionId: capped })).some((m) => m.role === 'user' && m.content === 'Keep going'));

  const cut = await ask('cut', 'CUT Write a lot.');
  await ended(cut);
  check('an answer that was cut off has its card', await page.getByText('got too long and was cut off').isVisible());
  await shot('4-cut');

  await ended(await ask('tick', 'TICK Give me the table.'));
  check('an answer beside a tick in the plan is on the page', (await page.getByText('The whole table.').isVisible()) && (await page.getByText('I gave the full answer above.').isVisible()));

  const lost = await ask('gone', 'GONE Look at page 1.');
  await ended(lost);
  check('a server that goes away: the work stays on the page', (await page.getByText('Anukri cannot reach your models').isVisible()) && (await page.getByText('Read 1 page').isVisible()) && (await circles()) === 0);
  await shot('6-gone');
  gone = false;
  await page.getByRole('button', { name: 'Keep going' }).click();
  await page.waitForTimeout(800);
  await ended(lost);
  check('and it goes on from there, not from the start', await page.getByText('It works again.').isVisible());

  slow = 700;
  await ask('far', 'SAME Look at page 1.');
  await page.getByText('Drafts', { exact: true }).first().click();
  await toast.waitFor({ timeout: 40000 });
  await page.waitForTimeout(6000);
  check('who is somewhere else sees it, and it stays', await toast.isVisible());
  await shot('5-far');
  await page.getByRole('button', { name: 'Open the chat' }).click();
  await card().waitFor();
  check('it leads to the chat, and goes away there', await toast.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false));
} catch (e) {
  failed++;
  console.error(e);
  await shot('error').catch(() => {});
} finally {
  server.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
