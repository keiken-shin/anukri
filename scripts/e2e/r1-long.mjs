// Release R1.11 check: one user flow on a long, real-looking document.
//
//   node scripts/e2e/r1-long.mjs <fixtures folder> <output folder>
//
// In a new project with the 60-page manual from make-fixtures.py, the user
// types a question into the chat box, gets an answer with numbered sources,
// opens one, and saves the answer as a Word file. The Save menu's system
// dialog cannot be answered by a script, so the save goes through the same
// command the dialog ends in (`save_answer`).

const { chromium } = await import('file:///D:/Projects/Experimental/meow/verdant/node_modules/playwright/index.mjs');
const fs = await import('node:fs');
const path = await import('node:path');
const { execFileSync } = await import('node:child_process');

const [FIX, OUT] = process.argv.slice(2);
if (!FIX || !OUT) {
  console.error('usage: node scripts/e2e/r1-long.mjs <fixtures folder> <output folder>');
  process.exit(2);
}
const PDF = 'HP-400 Maintenance Manual.pdf';
const TAG = 'E2E-R1 long';

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n        ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const origin = new URL(page.url()).origin;

let projectId = null;
try {
  const project = await call('create_project', { input: { name: TAG } });
  projectId = project.id;
  // The same two commands the project's Files tab uses to add a file.
  const bytes = fs.readFileSync(path.join(FIX, PDF));
  const objectId = await call('store_object', { data: Array.from(bytes) });
  await call('create_project_file', { input: { project_id: projectId, name: PDF, ext: 'pdf', size: bytes.length, object_id: objectId } });
  const doc = await call('index_document', { objectId, name: PDF, owner: projectId });
  check('the 60-page manual is read', doc.status === 'ready' && doc.pages === 60, `status=${doc.status} pages=${doc.pages} chunks=${doc.chunks}`);

  // The user asks in the project's own question box, which starts a chat.
  await page.goto(`${origin}/projects/${projectId}`);
  const box = page.getByPlaceholder(/Ask about this project/);
  await box.waitFor({ timeout: 15000 });
  await box.fill('What is the main relief valve set to? Say where the manual says it.');
  await box.press('Enter');
  await sleep(3000);
  for (let i = 0; i < 300; i++) {
    if ((await call('active_runs')).length === 0) break;
    await sleep(2000);
  }
  await sleep(1500);
  const session = (await call('get_project_sessions', { projectId }))[0];
  const last = (await call('get_messages', { sessionId: session.id })).filter((m) => m.role === 'assistant' && m.content).pop();
  const answer = (last?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const sources = last?.sources ? JSON.parse(last.sources) : [];
  check('the answer is right', /330\s*bar/.test(answer), answer.slice(0, 200).replace(/\n/g, ' / '));
  const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  check('the answer cites a source that holds the fact',
    cited.some((n) => sources.find((s) => s.n === n && /330 bar/.test(s.text))),
    `cited ${JSON.stringify([...new Set(cited)])}; sources ${sources.map((s) => `${s.n}:p${s.page}`).join(' ')}`);

  // The user opens a source chip.
  const chip = page.locator('button[aria-label^="Source "]').first();
  await chip.scrollIntoViewIfNeeded();
  await chip.click();
  const pop = page.locator('[data-slot="popover-content"][data-state="open"]');
  await pop.waitFor({ timeout: 5000 });
  const popText = await pop.innerText();
  check('a source chip shows the file, the page and the passage', popText.includes(PDF) && /page \d+/i.test(popText), popText.slice(0, 160).replace(/\n/g, ' / '));
  await page.screenshot({ path: path.join(OUT, 'r1-long-answer.png') });
  await page.keyboard.press('Escape');

  // Save the answer as Word, then read the file back.
  const docx = path.join(OUT, 'r1-long-answer.docx');
  await call('save_answer', { markdown: answer, title: 'Main relief valve setting', format: 'docx', path: docx });
  const xml = execFileSync('tar', ['-xOf', docx, 'word/document.xml']).toString();
  const text = xml.replace(/<[^>]+>/g, ' ');
  check('the Word file holds the answer and its value', /330\s*bar/.test(text), `${fs.statSync(docx).size} bytes`);
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
} finally {
  if (projectId) {
    // Deleting a project keeps its chats as loose chats, so remove the test's own.
    for (const s of await call('get_project_sessions', { projectId }).catch(() => [])) {
      await call('delete_session', { id: s.id }).catch(() => {});
    }
    await call('delete_project', { id: projectId }).catch(() => {});
  }
  await page.goto(`${origin}/`).catch(() => {});
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await browser.close();
process.exit(failed.length ? 1 : 0);
