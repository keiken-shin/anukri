// Long work goes on by itself (T11.31 to T11.37): one question about two PDF
// files with 240 pages, and nobody clicks anything.
//
//   python scripts/e2e/make-long-work.py <fixtures folder>
//   ANUKRI_DATA_DIR=<an empty folder> npm run app:debug
//   node scripts/e2e/long-work.mjs <fixtures folder> <output folder>
//
// It takes 10 to 40 minutes. Another model: E2E_MODEL=qwen3.5:9b. It changes the
// model in the settings and leaves its workspace there, so that a person can look
// at it.

const { chromium } = await import('playwright');
const fs = await import('node:fs');
const path = await import('node:path');

const [FIX, OUT] = process.argv.slice(2);
if (!FIX || !OUT) {
  console.error('usage: node scripts/e2e/long-work.mjs <fixtures folder> <output folder>');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });
const MODEL = process.env.E2E_MODEL ?? 'qwen3.8:27b';
// As in make-long-work.py. The rule R-n is on page 3 + 4n.
const MISSING = {
  1: 'effective pages', 2: 'amendment record', 5: 'leading particulars', 10: 'lubrication chart',
  14: 'battery servicing', 18: 'cleaning agents', 22: 'performance report', 23: 'disposal instructions',
};
const FILES = { 'Handbook Standard HS 0251.pdf': 112, 'T-90 Trainer User Manual.pdf': 128 };

let failed = 0;
const check = (name, pass, detail) => {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n        ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const origin = new URL(page.url()).origin;

for (const [key, value] of Object.entries({ first_start_done: 'true', ask_name: 'false', auto_remember: 'false', default_model: MODEL })) {
  await call('set_setting', { key, value });
}
await page.reload();
await page.getByRole('textbox', { name: 'Message' }).waitFor();
const project = await call('create_project', { input: { name: 'E2E-Long work' } });
for (const name of Object.keys(FILES)) {
  const bytes = fs.readFileSync(path.join(FIX, name));
  const objectId = await call('store_object', { data: Array.from(bytes) });
  await call('create_project_file', { input: { project_id: project.id, name, ext: 'pdf', size: bytes.length, object_id: objectId } });
  await call('index_document', { objectId, name, owner: project.id });
}

await page.goto(`${origin}/workspaces/${project.id}`);
const box = page.getByPlaceholder(/Ask about this workspace/);
await box.waitFor({ timeout: 20000 });
await box.fill(
  'Read the whole Handbook Standard HS 0251 and the whole T-90 Trainer User Manual, page by page. Do not search in them. Then list every requirement of the standard (R-01 and so on) that the manual does not meet, with the page of each. End with one line in this form: Not met: R-91, R-92',
);
await box.press('Enter');

// While it works: the page answers, and one circle turns at most.
let circles = 0;
let slowest = 0;
await sleep(4000);
while ((await call('active_runs')).length > 0) {
  const from = Date.now();
  circles = Math.max(circles, await page.locator('[role=article] .animate-spin').count());
  slowest = Math.max(slowest, Date.now() - from);
  await sleep(2000);
}
await sleep(1500);

const session = (await call('get_project_sessions', { projectId: project.id }))[0];
const run = (await call('get_session_runs', { sessionId: session.id }))[0];
const messages = await call('get_messages', { sessionId: session.id });
const work = await call('get_work', { sessionId: session.id });
const steps = await call('get_run_steps', { runId: run.id });
const answer = messages.filter((m) => m.role === 'assistant').at(-1)?.content.replace(/<think>[\s\S]*?<\/think>/g, '').trim() ?? '';
fs.writeFileSync(path.join(OUT, 'answer.md'), answer);
fs.writeFileSync(path.join(OUT, 'work.json'), JSON.stringify({ run, work, steps }, null, 1));
await page.screenshot({ path: path.join(OUT, 'answer.png') });

const minutes = ((Date.parse(run.ended_at) - Date.parse(run.started_at)) / 60000).toFixed(1);
check('one question, and it ends by itself', run.status === 'done', `${run.status}, ${run.steps_used} steps, ${minutes} minutes, ${work.notes.length} notes`);
for (const [name, pages] of Object.entries(FILES)) {
  const read = work.reads.find((r) => r.name === name)?.numbers.length ?? 0;
  check(`every page of ${name} was read`, read === pages, `${read} of ${pages}`);
}

// How often a page was given to the model a second time.
const seen = new Map();
for (const m of messages.filter((m) => m.role === 'tool')) {
  const r = JSON.parse(m.content);
  if (r.file && r.first) for (let n = r.first; n <= r.last; n++) seen.set(`${r.file} ${n}`, (seen.get(`${r.file} ${n}`) ?? 0) + 1);
}
const again = [...seen.values()].filter((n) => n > 1).length;
check('fewer than 5 of 100 pages were read twice', again <= seen.size * 0.05, `${again} of ${seen.size}`);

// The exact list, and for each rule its own subject and page: an answer once
// had all eight numbers, and beside them four wrong ones and made-up subjects.
const plain = answer.replace(/[\u2010\u2011]/g, '-').replace(/[\u00a0\u202f]/g, ' '); // some models write R\u201101
const last = plain.split('\n').filter((l) => /not met:/i.test(l)).pop() ?? '';
const listed = [...last.matchAll(/R-0?(\d+)/g)].map((m) => Number(m[1]));
check('the rules it calls "not met" are the right ones, and no others', listed.join() === Object.keys(MISSING).join(), last || 'no last line');
const has = (n, subject) => (line) => new RegExp(`R-0?${n}\\b`).test(line) && line.toLowerCase().includes(subject) && new RegExp(`\\b(p\\.?)?${3 + 4 * n}\\b`).test(line);
const wrong = Object.entries(MISSING).filter(([n, subject]) => !plain.split('\n').some(has(n, subject)));
check('each of them has its own subject and page', wrong.length === 0, `wrong: ${wrong.map(([n]) => n).join(', ')}. See ${path.join(OUT, 'answer.md')}`);

check('one circle at most while it works', circles <= 1, `${circles}`);
check('the page never froze', slowest < 3000, `slowest answer ${slowest} ms`);
check('no circle turns after the end', (await page.locator('[role=article] .animate-spin').count()) === 0);

await browser.close();
process.exit(failed ? 1 : 0);
