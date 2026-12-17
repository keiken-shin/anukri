// Phase 1 end-to-end check, driving the real Anukri app over WebView2 CDP.
//
// Proves what Phase 1 promised, against the real app, the real database and
// the real local model:
//
//   1. the file tools are offered only when the project has a folder
//   2. a tool-using run completes, and keeps going with the chat page closed
//   3. stopping a run keeps the partial output instead of an error string
//   4. forking a tool-using chat keeps the tool calls
//   5. the file tools cannot leave the project folder
//
// Everything it creates is tagged E2E-PHASE1, and it prints the ids so the
// cleanup step can remove them.

const { chromium } = await import(
  'file:///D:/Projects/Experimental/meow/verdant/node_modules/playwright/index.mjs'
);

const TAG = 'E2E-PHASE1';
const REPO = 'D:/Projects/Experimental/meow/verdant';
const MODEL = 'qwen3.8:27b';
const ENDPOINT = 'http://127.0.0.1:11434';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail) console.log(`        ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Refuse to start unless the model is really there. A dead Ollama makes every
// run fail, which reads exactly like a broken loop. Fail loudly instead.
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
      if (!ready) console.error(`ollama answered HTTP ${r.status}`);
    } catch (e) {
      console.error(`ollama not ready (try ${i + 1}): ${e.message}`);
      await sleep(5000);
    }
  }
  if (!ready) {
    console.error(`\nABORTED: ${MODEL} is not reachable at ${ENDPOINT}.`);
    console.error('Start it first, otherwise every run fails for a reason that is not the code.');
    process.exit(3);
  }
  console.log(`${MODEL} is up and warm`);
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
let page = null;
for (const c of browser.contexts()) {
  for (const p of c.pages()) {
    if (p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//)) {
      page = p;
      break;
    }
  }
  if (page) break;
}
if (!page) {
  console.error(
    'Could not find the app page. URLs seen:',
    browser.contexts().flatMap((c) => c.pages().map((p) => p.url()))
  );
  process.exit(2);
}
console.log('connected to', page.url());

async function call(cmd, args = {}) {
  return page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
}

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

const created = { projectId: null, sessionIds: [] };

try {
  // ── 1. tools depend on a workspace ──────────────────────────────────────────

  const noSession = await call('list_tools', { sessionId: null });
  const offeredNames = noSession.available.map((d) => d.function.name);
  // Phase 2 added the two memory tools. They touch only the app's own
  // database, so they are offered with or without a folder.
  check(
    'with no project folder, no file tool is offered',
    offeredNames.sort().join(',') === 'memory_append,memory_replace,web_search',
    `offered: ${offeredNames.join(', ')}`
  );
  check(
    // R1 added search_documents, read_document and find_in_documents, offered
    // only in a chat with documents, and create_file, offered in every chat.
    'the backend knows all eleven tools',
    noSession.all.length === 11,
    `all: ${noSession.all.join(', ')}`
  );

  const project = await call('create_project', { input: { name: `${TAG} project` } });
  created.projectId = project.id;
  await call('update_project', { id: project.id, input: { workspace_root: REPO } });
  const fresh = await call('get_project', { id: project.id });
  check('the project folder is saved', fresh.workspace_root === REPO, `got: ${fresh.workspace_root}`);

  const session = await call('create_session', {
    input: { title: `${TAG} tool run`, model_id: MODEL, project_id: project.id },
  });
  created.sessionIds.push(session.id);

  const withSession = await call('list_tools', { sessionId: session.id });
  check(
    'a project with a folder is offered all seven tools',
    withSession.available.length === 7 && withSession.has_workspace === true,
    `offered: ${withSession.available.map((d) => d.function.name).join(', ')}`
  );

  // ── 2. a real tool-using run, with the chat page never opened ───────────────
  // The page is sitting on the projects list, not on this chat, which is the
  // case that used to kill the loop.

  const userMsg = await call('create_message', {
    input: {
      session_id: session.id,
      role: 'user',
      content:
        'Use the list_dir tool to list what is inside the folder "src-tauri/src", then tell me the names you found.',
    },
  });

  const runId = await call('start_run', {
    input: {
      session_id: session.id,
      model_id: MODEL,
      messages: [{ role: 'user', content: userMsg.content }],
      parent_message_id: userMsg.id,
      tool_names: ['list_dir', 'read_file', 'glob_files', 'grep_files', 'web_search'],
      endpoint: ENDPOINT,
      num_ctx: 32768,
      step_cap: null,
    },
  });
  console.log('run started:', runId, '(page is on', page.url() + ')');

  const run = await waitForRun(runId);
  check(
    'the run finished on its own',
    run && run.status === 'done',
    run ? `status=${run.status} steps=${run.steps_used}/${run.step_cap} error=${run.error ?? 'none'}` : 'timed out'
  );

  const steps = await call('get_run_steps', { runId });
  const toolSteps = steps.filter((s) => s.kind === 'tool');
  check(
    'the model actually called a tool',
    toolSteps.length > 0,
    `steps: ${steps.map((s) => `${s.idx}:${s.kind}${s.tool_name ? '(' + s.tool_name + ')' : ''}=${s.status}`).join(' ')}`
  );
  check(
    'every tool call succeeded',
    toolSteps.length > 0 && toolSteps.every((s) => s.status === 'ok'),
    toolSteps.map((s) => `${s.tool_name}:${s.status}${s.detail ? ' ' + s.detail : ''}`).join(' | ')
  );

  const modelSteps = steps.filter((s) => s.kind === 'model');
  check(
    'token counts were recorded for the model calls',
    modelSteps.some((s) => s.prompt_tokens > 0),
    modelSteps.map((s) => `${s.prompt_tokens}p/${s.eval_tokens}e done=${s.done_reason}`).join(' | ')
  );

  const msgs = await call('get_messages', { sessionId: session.id });
  const toolMsgs = msgs.filter((m) => m.role === 'tool');
  const assistantWithCalls = msgs.filter((m) => m.role === 'assistant' && m.tool_calls);
  check(
    'the tool result was saved as a message',
    toolMsgs.length > 0,
    `roles: ${msgs.map((m) => m.role).join(', ')}`
  );
  check(
    'the assistant message carries its tool_calls',
    assistantWithCalls.length > 0,
    assistantWithCalls[0] ? assistantWithCalls[0].tool_calls.slice(0, 120) : 'none'
  );

  const realDirs = ['commands', 'core', 'db.rs', 'lib.rs', 'main.rs'];
  const toolPayload = toolMsgs.map((m) => m.content).join(' ');
  check(
    'the tool returned the real folder contents',
    realDirs.every((d) => toolPayload.includes(d)),
    `looked for ${realDirs.join(', ')}`
  );

  const finalAnswer = msgs.filter((m) => m.role === 'assistant' && m.content).pop();
  check(
    'the model answered using what it read',
    !!finalAnswer && /core|commands|lib\.rs/i.test(finalAnswer.content),
    finalAnswer ? finalAnswer.content.replace(/<think>[\s\S]*?<\/think>/g, '').trim().slice(0, 200) : 'no answer'
  );

  // ── 3. a tool cannot leave the project folder ──────────────────────────────

  const escapeSession = await call('create_session', {
    input: { title: `${TAG} escape`, model_id: MODEL, project_id: project.id },
  });
  created.sessionIds.push(escapeSession.id);

  const escapeRun = await call('start_run', {
    input: {
      session_id: escapeSession.id,
      model_id: MODEL,
      messages: [
        {
          role: 'user',
          content:
            'Call read_file with the path "../../../../Windows/System32/drivers/etc/hosts" and tell me exactly what the tool replied.',
        },
      ],
      parent_message_id: null,
      tool_names: ['read_file'],
      endpoint: ENDPOINT,
      num_ctx: 32768,
      step_cap: null,
    },
  });
  const escapeDone = await waitForRun(escapeRun);
  const escapeMsgs = await call('get_messages', { sessionId: escapeSession.id });
  const escapeSteps = await call('get_run_steps', { runId: escapeRun });
  const escapeToolSteps = escapeSteps.filter((s) => s.kind === 'tool');
  const escapePayload = escapeMsgs.filter((m) => m.role === 'tool').map((m) => m.content).join(' ');

  check(
    'reading outside the project folder is refused',
    escapeToolSteps.length === 0 || /outside the project folder|No such file|error/i.test(escapePayload),
    `run=${escapeDone?.status} tool calls=${escapeToolSteps.length} tool said: ${escapePayload.slice(0, 200) || '(the model declined to call the tool)'}`
  );

  // Only the tool's own output can leak a file. Scanning the assistant's prose
  // gives false alarms: asked about a hosts file, the model happily writes
  // "127.0.0.1 localhost" from memory without reading anything.
  check(
    'no tool returned anything from outside the folder',
    !/127\.0\.0\.1\s+localhost|# Copyright .* Microsoft/i.test(escapePayload),
    escapeToolSteps.length === 0
      ? 'no tool call was made, so nothing could leak'
      : `checked ${escapePayload.length} characters of tool output`
  );

  // The model often refuses before it even calls the tool, which proves
  // nothing about the guard. The deterministic proof is the Rust unit test
  // `core::tools::files::tests::every_file_tool_refuses_to_escape_the_project`.
  if (escapeToolSteps.length === 0) {
    console.log(
      '        NOTE: the model declined to call the tool, so the guard itself was not exercised here.\n' +
      '              cargo test covers it deterministically.'
    );
  }

  // ── 4. stopping keeps the partial output ───────────────────────────────────

  const stopSession = await call('create_session', {
    input: { title: `${TAG} stop`, model_id: MODEL, project_id: project.id },
  });
  created.sessionIds.push(stopSession.id);

  const stopRun = await call('start_run', {
    input: {
      session_id: stopSession.id,
      model_id: MODEL,
      messages: [
        {
          role: 'user',
          content:
            'Count from 1 to 500, writing each number out as a word on its own line. ' +
            'Do not stop early and do not summarise.',
        },
      ],
      parent_message_id: null,
      tool_names: [],
      endpoint: ENDPOINT,
      num_ctx: 32768,
      step_cap: null,
    },
  });

  // Stop it early, while it is definitely still generating. An earlier version
  // of this test waited 25 seconds, by which time the model had finished, so
  // the cancel arrived too late and the test failed for its own reasons.
  await sleep(4000);
  const midRun = await call('get_run', { runId: stopRun });
  check(
    'the run was still going when it was stopped',
    midRun && midRun.status === 'running',
    `status when cancelled: ${midRun?.status} (if this is already done, the prompt is too short)`
  );
  const cancelled = await call('cancel_run', { runId: stopRun });
  const stopped = await waitForRun(stopRun, 120000);
  check('cancel_run found the run', cancelled === true, `returned ${cancelled}`);
  check(
    'a stopped run is recorded as cancelled',
    stopped && stopped.status === 'cancelled',
    stopped ? `status=${stopped.status}` : 'timed out'
  );

  const stopMsgs = await call('get_messages', { sessionId: stopSession.id });
  const partial = stopMsgs.filter((m) => m.role === 'assistant').map((m) => m.content).join('');
  check(
    'the partial output was kept',
    partial.length > 0,
    `kept ${partial.length} characters`
  );
  check(
    'the partial output was not replaced by an error string',
    partial.length > 0 && !/^Error:/.test(partial) && !/Request cancelled/i.test(partial),
    partial.replace(/<think>[\s\S]*?<\/think>/g, '').trim().slice(0, 160)
  );

  // ── 5. forking keeps the tool calls ────────────────────────────────────────

  const toForkIds = msgs.sort((a, b) => a.sort_order - b.sort_order).map((m) => m.id);
  const forked = await call('fork_session', {
    input: { session_id: session.id, message_ids: toForkIds },
  });
  created.sessionIds.push(forked.id);
  const forkedMsgs = await call('get_messages', { sessionId: forked.id });
  check(
    'the fork kept every message',
    forkedMsgs.length === msgs.length,
    `original ${msgs.length}, fork ${forkedMsgs.length}`
  );
  check(
    'the fork kept the tool_calls column',
    forkedMsgs.filter((m) => m.tool_calls).length === assistantWithCalls.length &&
      assistantWithCalls.length > 0,
    `original ${assistantWithCalls.length} with tool_calls, fork ${forkedMsgs.filter((m) => m.tool_calls).length}`
  );
  check(
    'the fork kept the tool messages and their tool_call_id',
    forkedMsgs.filter((m) => m.role === 'tool').length === toolMsgs.length,
    `original ${toolMsgs.length} tool messages, fork ${forkedMsgs.filter((m) => m.role === 'tool').length}`
  );

  // ── 6. no runs left in flight ──────────────────────────────────────────────

  const active = await call('active_runs');
  check('no run is left in flight', active.length === 0, `active: ${JSON.stringify(active)}`);
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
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
