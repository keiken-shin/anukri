// Phase 2 end-to-end check, driving the real Anukri app over WebView2 CDP.
//
// Proves the Phase 2 "done when", against the real app, the real database and
// the real local model:
//
//   1. a fact the model writes to a memory block in one chat is recalled in a
//      later, separate chat
//   2. a project file's text reaches the prompt (it lives in the object store)
//   3. the context report is stored, comes back after a reload, adds up, and
//      its estimate is close to the tokens the model really read
//   4. the chat header shows the breakdown, and it opens and closes
//
// Everything it creates is tagged E2E-PHASE2. The project, its file, its
// object and its memory blocks are removed at the end; the sessions are
// removed by `node scripts/e2e/cleanup.mjs E2E-PHASE2`.

const { chromium } = await import('playwright');

const TAG = 'E2E-PHASE2';
const MODEL = process.env.E2E_MODEL || 'qwen3.8:27b';
const ENDPOINT = process.env.E2E_ENDPOINT || 'http://127.0.0.1:11434';
const SHOT = process.argv[2] || 'phase2-context-panel.png';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail) console.log(`        ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const visible = (s) => (s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

// A dead Ollama makes every run fail, which reads like a broken loop.
{
  let ready = false;
  for (let i = 0; i < 3 && !ready; i++) {
    try {
      const r = await fetch(`${ENDPOINT}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: MODEL,
          messages: [{ role: 'user', content: 'Say OK.' }],
          stream: false,
          keep_alive: '30m',
          options: { num_ctx: 32768, num_predict: 200 },
        }),
        signal: AbortSignal.timeout(300000),
      });
      ready = r.ok;
    } catch (e) {
      console.error(`ollama not ready (try ${i + 1}): ${e.message}`);
      await sleep(5000);
    }
  }
  if (!ready) {
    console.error(`\nABORTED: ${MODEL} is not reachable at ${ENDPOINT}.`);
    process.exit(3);
  }
  console.log(`${MODEL} is up and warm`);
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
if (!page) {
  console.error('Could not find the app page.');
  process.exit(2);
}
console.log('connected to', page.url());

const call = (cmd, args = {}) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

async function waitForRun(runId, timeoutMs = 420000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await call('get_run', { runId });
    if (last && last.status !== 'running') return last;
    await sleep(2000);
  }
  return last;
}

async function ask(sessionId, content, toolNames) {
  const userMsg = await call('create_message', {
    input: { session_id: sessionId, role: 'user', content },
  });
  const runId = await call('start_run', {
    input: {
      session_id: sessionId,
      model_id: MODEL,
      messages: [{ role: 'user', content }],
      parent_message_id: userMsg.id,
      tool_names: toolNames,
      endpoint: ENDPOINT,
      num_ctx: 32768,
      step_cap: null,
    },
  });
  const run = await waitForRun(runId);
  const steps = await call('get_run_steps', { runId });
  const msgs = await call('get_messages', { sessionId });
  const answer = visible(msgs.filter((m) => m.role === 'assistant' && m.content).pop()?.content);
  return { runId, run, steps, answer };
}

const created = { projectId: null, fileId: null, objectId: null, sessionIds: [] };
// user_facts is global, so the test writes to the user's real block. Keep
// what was there and put it back at the end.
const factsBefore =
  (await call('get_memory_blocks', { sessionId: null, projectId: null })).find((b) => b.label === 'user_facts')
    ?.content ?? '';

try {
  // ── setup: a project with one knowledge-base file ──────────────────────────

  const project = await call('create_project', { input: { name: `${TAG} project` } });
  created.projectId = project.id;

  // Real prose of a real size. On a prompt of a hundred tokens the chat
  // template's own fixed tokens are over a tenth of the count, which says
  // nothing about the estimate.
  const { readFileSync } = await import('node:fs');
  const filler = readFileSync(`${import.meta.dirname}/../../docs/setup-guide.md`, 'utf8')
    .repeat(3).slice(0, 8000);
  const fileText = `Team notes. The build server is called Pumpernickel.\n\n${filler}`;
  created.objectId = await call('store_object', { data: Array.from(new TextEncoder().encode(fileText)) });
  const file = await call('create_project_file', {
    input: {
      project_id: project.id,
      name: 'notes.md',
      ext: 'md',
      size: fileText.length,
      object_id: created.objectId,
      include_mode: 'inline',
    },
  });
  created.fileId = file.id;

  const before = await call('get_memory_blocks', { sessionId: null, projectId: project.id });
  check(
    'a new project starts with three empty memory blocks',
    before.length === 3 && before.every((b) => b.content === ''),
    before.map((b) => `${b.label}=${b.content.length}/${b.char_cap}`).join(' ')
  );

  // ── 1. the model writes a fact to memory ───────────────────────────────────

  const sA = await call('create_session', {
    input: { title: `${TAG} remember`, model_id: MODEL, project_id: project.id },
  });
  created.sessionIds.push(sA.id);

  const a = await ask(
    sA.id,
    'Please remember this for future chats: my cat is called Biscuit. ' +
      'Save it to your user_facts memory block with memory_append, then confirm.',
    ['memory_append', 'memory_replace']
  );
  const memSteps = a.steps.filter((s) => s.kind === 'tool' && s.tool_name?.startsWith('memory_'));
  check(
    'the first chat finished',
    a.run?.status === 'done',
    `status=${a.run?.status} steps=${a.steps.map((s) => `${s.idx}:${s.kind}${s.tool_name ? '(' + s.tool_name + ')' : ''}=${s.status}`).join(' ')}`
  );
  check(
    'the model called a memory tool, and it succeeded',
    memSteps.length > 0 && memSteps.every((s) => s.status === 'ok'),
    memSteps.map((s) => `${s.tool_name}:${s.status}${s.detail ? ' ' + s.detail : ''}`).join(' | ') || 'no memory tool call'
  );

  const after = await call('get_memory_blocks', { sessionId: null, projectId: project.id });
  const facts = after.find((b) => b.label === 'user_facts')?.content || '';
  check('the fact is in the user_facts block', /Biscuit/i.test(facts), `user_facts: ${JSON.stringify(facts)}`);

  // Since R1 user_facts belongs to the person, not the project (decision
  // T2.16): a chat outside the project must see the same fact.
  const global = await call('get_memory_blocks', { sessionId: null, projectId: null });
  check(
    'user_facts is shared with chats outside the project',
    /Biscuit/i.test(global.find((b) => b.label === 'user_facts')?.content || ''),
    'global user_facts checked'
  );
  check(
    "the project's own blocks stay in the project",
    !global.some((b) => b.label !== 'user_facts' && /Biscuit/i.test(b.content)),
    'global persona and task_state checked'
  );

  // ── 2. a later chat recalls it, and sees the file ──────────────────────────

  const sB = await call('create_session', {
    input: { title: `${TAG} recall`, model_id: MODEL, project_id: project.id },
  });
  created.sessionIds.push(sB.id);

  const b = await ask(
    sB.id,
    'Two quick questions. What is my cat called? And what is the build server called? Answer in one short line.',
    []
  );
  check('the second chat finished', b.run?.status === 'done', `status=${b.run?.status}`);
  check('a new chat recalls the fact from memory', /Biscuit/i.test(b.answer), `answer: ${b.answer.slice(0, 200)}`);
  check('a project file reached the prompt', /Pumpernickel/i.test(b.answer), `answer: ${b.answer.slice(0, 200)}`);

  // ── 3. the report ──────────────────────────────────────────────────────────

  const report = await call('get_context_report', { sessionId: sB.id });
  const byKind = Object.fromEntries((report?.sections || []).map((s) => [s.kind, s]));
  check(
    'the report is stored and read back whole',
    !!report && typeof report.free_tokens === 'number' && typeof report.chars_per_token === 'number',
    report ? JSON.stringify(report).slice(0, 300) : 'no report'
  );
  check(
    'memory and the project file are in the report',
    byKind.memory?.included && byKind.files?.included && byKind.files.tokens > 0,
    (report?.sections || []).map((s) => `${s.kind}:${s.included ? 'in' : 'out'}:${s.tokens}`).join(' ')
  );
  const summed = (report?.sections || []).filter((s) => s.included).reduce((n, s) => n + s.tokens, 0);
  check(
    'the report adds up and stays inside the budget',
    summed === report?.used_tokens &&
      report.used_tokens <= report.budget_tokens &&
      report.free_tokens === report.budget_tokens - report.used_tokens,
    `sections ${summed}, used ${report?.used_tokens}, budget ${report?.budget_tokens}, free ${report?.free_tokens}`
  );
  check(
    'calibration has moved off the starting guess after real calls',
    report && Math.abs(report.chars_per_token - 3.22) > 1e-6,
    `chars per token now ${report?.chars_per_token}`
  );

  const firstModel = b.steps.find((s) => s.kind === 'model');
  const real = firstModel?.prompt_tokens;
  const err = real ? (report.used_tokens - real) / real : null;
  check(
    'the estimate is within 20% of what the model really read',
    err !== null && Math.abs(err) <= 0.2,
    `estimated ${report?.used_tokens}, model read ${real}, error ${err === null ? 'n/a' : (err * 100).toFixed(1) + '%'}`
  );

  const aReport = await call('get_context_report', { sessionId: sA.id });
  check(
    'with tools on, the tool definitions are charged',
    aReport?.sections?.[0]?.kind === 'tools' && aReport.sections[0].tokens > 0,
    aReport ? aReport.sections.map((s) => `${s.kind}:${s.tokens}`).join(' ') : 'no report'
  );
  // create_file is offered in every chat, so a chat with no tools picked
  // still pays for that one definition, and only that one.
  check(
    'with no tools picked, only the always-on create_file tool is charged',
    byKind.tools?.tokens > 0 && byKind.tools.tokens < aReport.sections[0].tokens,
    `no tools picked: ${byKind.tools?.tokens}, tools on: ${aReport?.sections?.[0]?.tokens}`
  );

  // ── 4. the header shows it, after a full reload ────────────────────────────

  await page.goto(`${new URL(page.url()).origin}/chat/${sB.id}`);
  const pill = page.getByTitle('See what Anukri has in mind');
  await pill.waitFor({ timeout: 20000 });
  const pillText = (await pill.innerText()).trim();
  check('after a reload the chat box shows the stored report', /\d+ pages? left/.test(pillText), `pill: ${pillText}`);

  await pill.click();
  const panel = page.locator('[data-slot="popover-content"][data-state="open"]');
  await panel.waitFor({ timeout: 5000 });
  const panelText = await panel.innerText();
  check(
    'clicking it lists every source and its cost',
    /What Anukri has in mind/.test(panelText) && /notes/i.test(panelText) && /documents|files/i.test(panelText) && /chat|conversation/i.test(panelText),
    panelText.replace(/\s+/g, ' ').slice(0, 240)
  );

  const pillBox = await pill.boundingBox();
  const panelBox = await panel.boundingBox();
  check(
    'the panel opens above the button, not in the middle of the window',
    !!pillBox && !!panelBox && panelBox.y + panelBox.height <= pillBox.y + 1 &&
      Math.abs(panelBox.x + panelBox.width - (pillBox.x + pillBox.width)) < 2,
    `pill ${JSON.stringify(pillBox)} panel ${JSON.stringify(panelBox)}`
  );
  await page.screenshot({ path: SHOT });
  console.log(`        screenshot: ${SHOT}`);

  await page.keyboard.press('Escape');
  await sleep(300);
  check('Escape closes it', (await page.locator('[data-slot="popover-content"][data-state="open"]').count()) === 0, '');

  await page.goto(`${new URL(page.url()).origin}/`);

  const active = await call('active_runs');
  check('no run is left in flight', active.length === 0, `active: ${JSON.stringify(active)}`);
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
} finally {
  // The project's own leftovers. Sessions are removed by cleanup.mjs.
  try {
    if (created.fileId) await call('delete_project_file', { id: created.fileId });
    if (created.objectId) await call('delete_object', { id: created.objectId });
    if (created.projectId) {
      await call('delete_project', { id: created.projectId });
      const orphans = await call('get_memory_blocks', { sessionId: null, projectId: created.projectId });
      // Asking for a scope creates its empty rows, so this only proves the
      // content went with the project; the rows are removed again below.
      // user_facts is shared, so it keeps the fact; only the project's own
      // blocks must be gone.
      check('deleting the project took its memory with it', orphans.filter((b) => b.label !== 'user_facts').every((b) => b.content === ''), '');
      await call('delete_project', { id: created.projectId });
    }
  } catch (e) {
    console.error('cleanup of the project failed:', e);
  }
  try {
    await call('set_memory_block', { sessionId: null, projectId: null, label: 'user_facts', content: factsBefore });
  } catch (e) {
    console.error('could not restore user_facts:', e);
  }
}

console.log('\n--- CREATED ---');
console.log(JSON.stringify(created));
console.log('\n--- SUMMARY ---');
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('FAILED:');
  for (const f of failed) console.log(`  - ${f.name}${f.detail ? ': ' + f.detail : ''}`);
}
process.exit(failed.length ? 1 : 0);
