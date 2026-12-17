// Release R1.24 and R1.25 check: a linked folder, and answers with checked
// sources.
//
// Drives the real app over WebView2 CDP, with the real database, chat model
// and embedding model. Proves:
//
//   1. linking a folder reads its documents in place, subfolders included,
//      and skips what it cannot read
//   2. a second sync with nothing changed does nothing; a new, a changed and
//      a removed file are each picked up
//   3. an answer cites [n], and every [n] is a passage the model was given,
//      saved with the answer, pointing at the right page
//   4. an exact part number is found on every page it occurs
//   5. a whole page can be read on request, and is cited as its own source
//   6. the source chip opens the passage in the chat (screenshots)
//   7. unlinking forgets the folder's documents and leaves the files alone
//
//   python scripts/e2e/make-fixtures.py <fixtures folder>
//   node scripts/e2e/r1-folder.mjs <fixtures folder> <screenshots folder>
// Everything is tagged E2E-R1F and removed at the end.

const { chromium } = await import(
  'file:///D:/Projects/Experimental/meow/verdant/node_modules/playwright/index.mjs'
);
const fs = await import('node:fs');
const path = await import('node:path');

const TAG = 'E2E-R1F';
const MODEL = 'qwen3.8:27b';
const ENDPOINT = 'http://127.0.0.1:11434';
const [FIX, SHOTS] = process.argv.slice(2);
if (!FIX || !SHOTS) {
  console.error('usage: node scripts/e2e/r1-folder.mjs <fixtures folder> <screenshots folder>');
  process.exit(2);
}
const PDF = 'HP-400 Maintenance Manual.pdf';
const DOCX = 'HP-400 Commissioning Report.docx';
const XLSX = 'HP-400 Spare Parts.xlsx';

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n        ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const visible = (s) => (s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
const cited = (s) => [...s.matchAll(/\[(\d{1,3})\]/g)].map((m) => Number(m[1]));

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

async function waitReady(projectId, timeoutMs = 900000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const docs = (await call('get_documents', { owner: projectId })).filter((d) => d.path);
    if (docs.length && docs.every((d) => d.status !== 'reading')) return docs;
    await sleep(3000);
  }
  return (await call('get_documents', { owner: projectId })).filter((d) => d.path);
}

async function ask(sessionId, content) {
  const userMsg = await call('create_message', { input: { session_id: sessionId, role: 'user', content } });
  const history = (await call('get_messages', { sessionId }))
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)
    .map((m) => ({ role: m.role, content: visible(m.content) }));
  const runId = await call('start_run', {
    input: {
      session_id: sessionId, model_id: MODEL, messages: history, parent_message_id: userMsg.id,
      tool_names: [], endpoint: ENDPOINT, num_ctx: 32768, step_cap: null,
    },
  });
  const t0 = Date.now();
  let run;
  while (Date.now() - t0 < 900000) {
    run = await call('get_run', { runId });
    if (run && run.status !== 'running') break;
    await sleep(2000);
  }
  const steps = await call('get_run_steps', { runId });
  const msgs = await call('get_messages', { sessionId });
  const last = msgs.filter((m) => m.role === 'assistant' && m.content).pop();
  return { run, steps, answer: visible(last?.content), sources: last?.sources ? JSON.parse(last.sources) : [] };
}

/** Every [n] in the answer is a source the model was given. */
function checkCitations(label, r) {
  const ns = cited(r.answer);
  const known = new Set(r.sources.map((s) => s.n));
  const unknown = ns.filter((n) => !known.has(n));
  check(`${label}: the answer cites sources, and every one was given to the model`, ns.length > 0 && unknown.length === 0,
    `cited ${JSON.stringify([...new Set(ns)])}, saved ${r.sources.length}, unknown ${JSON.stringify(unknown)}`);
}

// ── a folder like a team's share: documents, a subfolder, and noise ─────────
const root = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP), 'anukri-linked-'));
fs.mkdirSync(path.join(root, 'Reports'));
fs.mkdirSync(path.join(root, '.git'));
fs.copyFileSync(path.join(FIX, PDF), path.join(root, PDF));
fs.copyFileSync(path.join(FIX, DOCX), path.join(root, 'Reports', DOCX));
fs.copyFileSync(path.join(FIX, XLSX), path.join(root, XLSX));
fs.writeFileSync(path.join(root, 'shift notes.txt'), 'Night shift: press 2 stopped twice, seal kit ordered.');
fs.writeFileSync(path.join(root, 'site video.mp4'), 'not a document');
fs.writeFileSync(path.join(root, '.git', 'config'), 'hidden');

let projectId = null;
const sessions = [];
try {
  // ── 1. link ────────────────────────────────────────────────────────────────
  const project = await call('create_project', { input: { name: `${TAG} project` } });
  projectId = project.id;
  await call('update_project', { id: project.id, input: { workspace_root: root } });
  const first = await call('sync_folder', { projectId: project.id });
  check('linking reads the documents in place, subfolders included, nothing else',
    first.added === 4 && first.files === 4, JSON.stringify(first));
  const t0 = Date.now();
  let docs = await waitReady(project.id);
  check('every file is read', docs.length === 4 && docs.every((d) => d.status === 'ready'),
    `${((Date.now() - t0) / 1000).toFixed(0)} s: ` + docs.map((d) => `${d.name}=${d.status}${d.error ? ` (${d.error})` : ''}`).join(', '));
  check('a file in a subfolder is named by its path', docs.some((d) => d.name === `Reports/${DOCX}`), docs.map((d) => d.name).join(', '));

  // ── 2. sync ────────────────────────────────────────────────────────────────
  const again = await call('sync_folder', { projectId: project.id });
  check('a sync with nothing changed reads nothing', again.added === 0 && again.changed === 0 && again.removed === 0, JSON.stringify(again));
  fs.writeFileSync(path.join(root, 'shift notes.txt'), 'Night shift: press 2 stopped twice. Seal kit HK-7731 ordered by M. Okafor.');
  fs.writeFileSync(path.join(root, 'Reports', 'audit.md'), '# Audit 2026\n\nThe press passed the yearly audit.');
  fs.unlinkSync(path.join(root, XLSX));
  const changed = await call('sync_folder', { projectId: project.id });
  check('a new, a changed and a removed file are each picked up',
    changed.added === 1 && changed.changed === 1 && changed.removed === 1, JSON.stringify(changed));
  docs = await waitReady(project.id);
  check('...and read', docs.length === 4 && docs.every((d) => d.status === 'ready'), docs.map((d) => `${d.name}=${d.status}`).join(', '));
  // Put the workbook back for the part-number question.
  fs.copyFileSync(path.join(FIX, XLSX), path.join(root, XLSX));
  await call('sync_folder', { projectId: project.id });
  docs = await waitReady(project.id);

  // ── 3. a cited answer ──────────────────────────────────────────────────────
  const s = await call('create_session', { input: { title: `${TAG} chat`, model_id: MODEL, project_id: project.id } });
  sessions.push(s.id);
  const q1 = await ask(s.id, 'What is the main relief valve set to?');
  check('the answer is right', /330\s*bar/.test(q1.answer), q1.answer.slice(0, 200).replace(/\n/g, ' / '));
  checkCitations('relief valve', q1);
  const p12 = q1.sources.filter((x) => cited(q1.answer).includes(x.n) && x.file === PDF && x.page === 12);
  check('a cited source is page 12 of the manual, and holds the fact', p12.length > 0 && p12.some((x) => x.text.includes('330 bar')),
    q1.sources.map((x) => `[${x.n}] ${x.file} p.${x.page}`).join(', '));

  // ── 4. an exact term ───────────────────────────────────────────────────────
  const q2 = await ask(s.id, 'Where does HK-7731 appear? List every file and page.');
  const tools2 = q2.steps.filter((x) => x.tool_name).map((x) => `${x.tool_name}:${x.status}`);
  check('the part number is found in the manual, the parts list and the notes',
    /37/.test(q2.answer) && /Spare Parts/i.test(q2.answer) && /shift notes/i.test(q2.answer),
    `tools ${tools2.join(', ') || 'none'}; ${q2.answer.slice(0, 300).replace(/\n/g, ' / ')}`);
  checkCitations('part number', q2);

  // ── 5. a whole page ────────────────────────────────────────────────────────
  const q3 = await ask(s.id, `Read page 52 of the maintenance manual in full. What is the minimum safety distance?`);
  const read = q3.steps.filter((x) => x.tool_name === 'read_document');
  check('the model read the page with read_document', read.length > 0 && read.every((x) => x.status === 'ok'),
    q3.steps.filter((x) => x.tool_name).map((x) => `${x.tool_name}:${x.status}`).join(', ') || 'no tools');
  check('the answer is right', /420\s*mm/.test(q3.answer), q3.answer.slice(0, 200).replace(/\n/g, ' / '));
  checkCitations('whole page', q3);
  check('the whole page is a source', q3.sources.some((x) => x.page === 52 && x.text.includes('Page 52 of 60')),
    q3.sources.map((x) => `[${x.n}] p.${x.page} ${x.text.length} chars`).join(', '));

  // ── 6. the chips in the chat ──────────────────────────────────────────────
  await page.goto(`${new URL(page.url()).origin}/chat/${s.id}`);
  const chip = page.locator('button[aria-label^="Source "]').first();
  await chip.waitFor({ timeout: 15000 });
  check('answers show their sources as chips', (await page.locator('button[aria-label^="Source "]').count()) > 0);
  // The chat loads its messages twice on open; let it settle first.
  await sleep(2500);
  await chip.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, 'sources-chips.png') });
  await chip.click();
  const pop = page.locator('[data-slot="popover-content"][data-state="open"]');
  await pop.waitFor({ timeout: 5000 });
  const popText = await pop.innerText();
  check('a chip opens its passage', /^Source \d+/.test(popText) && popText.length > 80, popText.slice(0, 120).replace(/\n/g, ' / '));
  await page.screenshot({ path: path.join(SHOTS, 'sources-popover.png') });
  await page.keyboard.press('Escape');

  // ── the folder screen ──────────────────────────────────────────────────────
  await page.goto(`${new URL(page.url()).origin}/projects/${project.id}`);
  await page.getByRole('tab', { name: /^Files/ }).first().click().catch(() => {});
  await page.getByText(/Read in place and never changed/).waitFor({ timeout: 10000 });
  await page.screenshot({ path: path.join(SHOTS, 'linked-folder.png') });
  check('the Files tab shows the folder and its files', await page.getByText(`Reports/${DOCX}`).isVisible());

  // ── 7. unlink ──────────────────────────────────────────────────────────────
  await call('update_project', { id: project.id, input: { workspace_root: '' } });
  const gone = await call('sync_folder', { projectId: project.id });
  const left = (await call('get_documents', { owner: project.id })).filter((d) => d.path);
  check('unlinking forgets the folder\'s documents', gone.removed === 5 && left.length === 0, JSON.stringify(gone));
  check('...and leaves the files on disk', fs.existsSync(path.join(root, PDF)) && fs.existsSync(path.join(root, 'Reports', DOCX)));
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
} finally {
  for (const id of sessions) await call('delete_session', { id }).catch(() => {});
  if (projectId) await call('delete_project', { id: projectId }).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
  await page.goto(`${new URL(page.url()).origin}/`).catch(() => {});
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
