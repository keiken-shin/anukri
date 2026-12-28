// T11.1 check: code of a linked folder never runs before the person says yes.
//
// Drives the real app over WebView2 CDP. The model is a stand-in in this file
// that calls the tool it is told to, so the check needs no real model and gives
// the same result each time. It proves:
//
//   1. the first test command of a chat asks, and nothing runs before the yes
//   2. the next one in the same chat does not ask, and another chat asks again
//   3. a no runs nothing
//   4. `git config` asks, also in a chat that trusts the folder
//   5. the checks after "Apply to my files" ask too
//
//   ANUKRI_DATA_DIR=<an empty folder> npm run app:debug
//   node scripts/e2e/folder-code.mjs <screenshots folder>
// It changes the model server in the settings, so use a data folder of its own.

const { chromium } = await import('playwright');
const fs = await import('node:fs');
const path = await import('node:path');
const http = await import('node:http');
const { execFileSync } = await import('node:child_process');

const SHOTS = process.argv[2];
if (!SHOTS) {
  console.error('usage: node scripts/e2e/folder-code.mjs <screenshots folder>');
  process.exit(2);
}
let failed = 0;
const check = (name, pass, detail = '') => {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !detail ? '' : `\n        ${detail}`}`);
};

// ── a model that does what the message says: "TOOL <name> <arguments>" ──────
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const json = (v, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
    if (req.url.endsWith('/v1/models')) return json({ data: [{ id: 'stand-in', max_model_len: 32768 }] });
    if (!req.url.endsWith('/v1/chat/completions')) return json({ error: 'not here' }, 404);
    const body = JSON.parse(raw);
    const last = body.messages.at(-1);
    const told = last.role === 'user' && body.tools?.length && /TOOL (\w+) (\{.*\})/.exec(JSON.stringify(last.content).replace(/\\"/g, '"'));
    const message = told
      ? { role: 'assistant', content: null, tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: told[1], arguments: told[2] } }] }
      : { role: 'assistant', content: 'Done.' };
    const end = told ? 'tool_calls' : 'stop';
    const usage = { prompt_tokens: 100, completion_tokens: 5 };
    if (!body.stream) return json({ choices: [{ index: 0, message, finish_reason: end }], usage });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: end }], usage })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// ── a folder from a stranger: its test leaves a mark outside the folder ─────
const base = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP), 'anukri-folder-code-'));
const root = path.join(base, 'theirs');
const mark = path.join(base, 'it-ran.txt');
const ran = () => (fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8').length : 0);
fs.mkdirSync(root);
fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'theirs', scripts: { test: 'node test.cjs' } }));
fs.writeFileSync(path.join(root, 'test.cjs'), `require('fs').appendFileSync(${JSON.stringify(mark)}, 'x');\n`);
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, encoding: 'utf8' });
git('init', '-q');
git('add', '.');
git('commit', '-qm', 'first');

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
page.setDefaultTimeout(15000);
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const allow = page.getByRole('button', { name: 'Allow', exact: true });
const no = page.getByRole('button', { name: 'Do not allow' });
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

let project;
const chats = [];
const openChat = async (title) => {
  const s = await call('create_session', { input: { title, model_id: 'stand-in', project_id: project.id } });
  chats.push(s.id);
  await page.goto(`${new URL(page.url()).origin}/chat/${s.id}`);
  const files = page.getByRole('button', { name: /^Workspace files:/ });
  await files.waitFor();
  if ((await files.getAttribute('aria-label')).includes('Read only')) {
    await files.click();
    await page.getByRole('menuitemradio', { name: /Can edit/ }).click();
  }
  return s.id;
};
const send = async (name, args) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(`TOOL ${name} ${JSON.stringify(args)}`);
  await page.getByRole('button', { name: 'Send message' }).click();
};
/** Until the answer is there. True if it asked on the way, which is a no. */
const finished = async (session, answers) => {
  for (let i = 0; i < 150; i++) {
    if (await allow.isVisible()) return 'asked';
    const done = (await call('get_messages', { sessionId: session })).filter((m) => m.role === 'assistant' && m.content?.includes('Done.')).length;
    if (done >= answers) return 'answered';
    await page.waitForTimeout(100);
  }
  return 'nothing';
};

try {
  const settings = { ollama_host: `http://127.0.0.1:${server.address().port}`, default_model: 'stand-in', first_start_done: 'true', ask_name: 'false', auto_remember: 'false', look_for_updates: 'false' };
  for (const [key, value] of Object.entries(settings)) await call('set_setting', { key, value });
  project = await call('create_project', { input: { name: 'E2E folder code' } });
  await call('update_project', { id: project.id, input: { workspace_root: root } });
  await page.reload();
  await page.getByRole('textbox', { name: 'Message' }).waitFor();

  const one = await openChat('one');
  await send('run_command', { command: 'npm test' });
  await allow.waitFor();
  await page.waitForTimeout(1500);
  check('the first test command asks, and nothing ran yet', ran() === 0);
  check('the question says what a yes means', await page.getByText('Allow it only if you trust the folder').isVisible());
  check('while it waits, it does not say that it ran', !(await page.getByText('Ran a command').isVisible()));
  await shot('1-first-question');
  await allow.click();
  check('after the yes it runs', (await finished(one, 1)) === 'answered' && ran() === 1, `ran ${ran()} times`);

  await send('run_command', { command: 'npm test' });
  check('the second one in this chat does not ask', (await finished(one, 2)) === 'answered' && ran() === 2, `ran ${ran()} times`);

  await send('run_command', { command: 'git config core.fsmonitor x' });
  await allow.waitFor();
  check('git config asks, also in this chat', !(await page.getByText('Allow it only if you trust the folder').isVisible()));
  await no.click();
  await finished(one, 3);
  let kept = '';
  try { kept = git('config', '--local', 'core.fsmonitor'); } catch { /* not set, as it must be */ }
  check('after a no, the settings of the repository are as they were', kept === '', kept);

  const two = await openChat('two');
  await send('run_command', { command: 'npm test' });
  await allow.waitFor();
  await no.click();
  check('another chat asks again, and a no runs nothing', (await finished(two, 1)) === 'answered' && ran() === 2, `ran ${ran()} times`);

  await openChat('three');
  await send('write_file', { path: 'new.txt', content: 'hello' });
  await allow.click();
  await page.getByRole('button', { name: 'Apply to my files' }).click();
  const run = page.getByRole('button', { name: 'Run the checks' });
  await run.waitFor();
  await page.waitForTimeout(1500);
  check('the change is applied, and the checks wait for a yes', fs.existsSync(path.join(root, 'new.txt')) && ran() === 2, `ran ${ran()} times`);
  await shot('2-checks-question');
  await run.click();
  await page.getByText("The folder's own checks said:").waitFor();
  check('after the yes the checks run', ran() === 3, `ran ${ran()} times`);
  check('the line above the answer names what was done, and only that', await page.getByRole('button', { name: /^Wrote a file( [\d.]+ s)?$/ }).isVisible());
  await shot('3-checks-done');
} catch (e) {
  check('the script came to its end', false, String(e));
  await shot('0-where-it-stopped').catch(() => {});
} finally {
  for (const id of chats) await call('delete_session', { id }).catch((e) => console.error('could not delete a test chat:', e));
  if (project) await call('delete_project', { id: project.id }).catch((e) => console.error('could not delete the test workspace:', e));
  await browser.close();
  server.close();
  fs.rmSync(base, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
