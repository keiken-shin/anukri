// Phase 0, T0.3 and T0.4: the reality gate.
//
// Question: does the harness lift a 27B local model, or not?
//
// Three conditions, same tasks, same scorer:
//   A  baseline  one shot, free text out, lenient JSON scrape (what the app does today)
//   B  harness   schema-constrained output + mechanical check + retry with the error fed back
//   C  tools     everything in B, plus a real tool the model can call to look at the repo
//
// Condition C exists because the first A-against-B run gave zero lift. On the
// one task that was hard, the model guessed file paths, the check said the
// paths do not exist, and the retry could not do better, because nothing in
// the loop let the model find out which paths are real. Schema and retry
// shape an answer. They cannot ground it. C tests grounding.
//
// The scorer is mechanical in every condition. No model grades anything.
//
// Usage: node scripts/gate/run-gate.mjs [num_ctx] [runsPerCondition]
// Filters: GATE_TASKS=tasklist GATE_CONDS=tools node scripts/gate/run-gate.mjs 32768 5
// Stdlib only. Run from the repository root.

import { readFileSync, writeFileSync, existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const HOST = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
const MODEL = process.env.GATE_MODEL || 'qwen3.8:27b';
const NUM_CTX = parseInt(process.argv[2] || '32768', 10);
const RUNS = parseInt(process.argv[3] || '5', 10);
const MAX_RETRIES = 2;
const MAX_TOOL_STEPS = 8;

const TASK_FILTER = (process.env.GATE_TASKS || '').split(',').filter(Boolean);
const COND_FILTER = (process.env.GATE_CONDS || '').split(',').filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chat(messages, format, tools) {
  const body = {
    model: MODEL,
    messages,
    stream: false,
    keep_alive: '10m',
    options: { num_ctx: NUM_CTX, temperature: 0 },
  };
  if (format) body.format = format;
  if (tools) body.tools = tools;
  const res = await fetch(HOST + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(900000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  return j.message ?? { content: '' };
}

// The baseline's parser: find the outermost JSON object or array.
// This mirrors src/services/graphExtraction.ts, so condition A is the app's
// real behaviour today and not a strawman.
function scrapeJson(text) {
  const stripped = text.replace(/```(json)?/gi, '').trim();
  const m = stripped.match(/[[{][\s\S]*[\]}]/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}

// ── ground truth ──────────────────────────────────────────────────────────────

const GROUND_COMMANDS = readFileSync('src-tauri/src/lib.rs', 'utf8')
  .split('\n')
  .map((l) => l.match(/^\s+(?:commands::\w+::|tools::)(\w+),/))
  .filter(Boolean)
  .map((m) => m[1])
  .sort();

const LIB_RS = readFileSync('src-tauri/src/lib.rs', 'utf8');

const SESSIONS_SNIPPET = readFileSync('src-tauri/src/commands/sessions.rs', 'utf8')
  .split('\n')
  .slice(194, 250)
  .join('\n');

const BUG_LIST = `
1. Forking a chat that used tools loses the tool calls. The clone query omits two columns.
2. Memories are stored but never reach any prompt. Nothing reads them into context.
3. The agent loop has no step cap, so a tool loop can run forever.
4. Context overflow is handled by slicing the string and appending a warning.
5. The only registered tool is a web search.
6. Every Tauri command is synchronous and holds one mutex, so a slow call blocks all IPC.
`.trim();

// ── tasks ─────────────────────────────────────────────────────────────────────

const tmp = mkdtempSync(join(tmpdir(), 'gate-'));

function gitApplyCheck(diff) {
  const p = join(tmp, `patch-${Date.now()}-${Math.random().toString(36).slice(2)}.diff`);
  writeFileSync(p, diff.endsWith('\n') ? diff : diff + '\n');
  try {
    execFileSync('git', ['apply', '--check', '--whitespace=nowarn', p], { stdio: 'pipe' });
    return { ok: true };
  } catch (e) {
    const err = (e.stderr?.toString() || e.message || '').trim();
    return { ok: false, error: err.slice(0, 400) };
  }
}

// ── the one tool condition C gets ─────────────────────────────────────────────
//
// list_dir, read-only, confined to the repository. This is the smallest tool
// that turns "guess a file path" into "look it up".

const REPO_ROOT = resolve('.');

const LIST_DIR_TOOL = {
  type: 'function',
  function: {
    name: 'list_dir',
    description:
      'List the files and folders directly inside a repository-relative directory. ' +
      'Use it to confirm a file path really exists before you report it. ' +
      'Example argument: {"path": "src/services"}',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Repository-relative directory, forward slashes. "." for the root.' } },
      required: ['path'],
    },
  },
};

function listDir(rawPath) {
  const rel = String(rawPath ?? '.').replace(/\\/g, '/').replace(/^\/+/, '') || '.';
  const abs = resolve(REPO_ROOT, rel);
  if (abs !== REPO_ROOT && !abs.startsWith(REPO_ROOT + sep)) {
    return { error: 'Path is outside the repository.' };
  }
  if (!existsSync(abs)) return { error: `No such directory: ${rel}` };
  if (!statSync(abs).isDirectory()) return { error: `Not a directory: ${rel}` };
  const entries = readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.name !== 'node_modules' && e.name !== 'target' && e.name !== '.git')
    .map((e) => (e.isDirectory() ? e.name + '/' : e.name))
    .sort();
  return { path: rel, entries };
}

function runTool(call) {
  const name = call?.function?.name;
  if (name !== 'list_dir') return { error: `Unknown tool: ${name}` };
  let args = call.function.arguments;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      return { error: 'Arguments were not valid JSON.' };
    }
  }
  return listDir(args?.path);
}

const TASKS = [
  {
    id: 'inventory',
    why: 'exact multi-item extraction. 57 items, easy to drop or invent one.',
    prompt:
      `Here is a Rust file.\n\n${LIB_RS}\n\n` +
      `List the name of every Tauri command registered in the invoke_handler macro. ` +
      `Use the bare function name only, for example get_sessions. ` +
      `Return JSON: {"commands": ["..."]}`,
    schema: {
      type: 'object',
      properties: { commands: { type: 'array', items: { type: 'string' } } },
      required: ['commands'],
    },
    check(out) {
      const got = out?.commands;
      if (!Array.isArray(got)) return { ok: false, error: 'No "commands" array in the output.' };
      const g = [...new Set(got.map(String))].sort();
      const missing = GROUND_COMMANDS.filter((c) => !g.includes(c));
      const invented = g.filter((c) => !GROUND_COMMANDS.includes(c));
      if (!missing.length && !invented.length) return { ok: true };
      return {
        ok: false,
        error:
          `Expected exactly ${GROUND_COMMANDS.length} names. ` +
          (missing.length ? `Missing ${missing.length}: ${missing.slice(0, 8).join(', ')}. ` : '') +
          (invented.length ? `Not in the file ${invented.length}: ${invented.slice(0, 8).join(', ')}.` : ''),
      };
    },
  },
  {
    id: 'patch',
    why: 'unified diff format. Mechanically checked by git apply, models get hunk headers wrong.',
    prompt:
      `This Rust function clones messages when forking a chat session. ` +
      `It drops the tool_calls and tool_call_id columns, so forking a chat that used tools loses them.\n\n` +
      `File: src-tauri/src/commands/sessions.rs, starting at line 195.\n\n` +
      `${SESSIONS_SNIPPET}\n\n` +
      `Produce a unified diff that adds tool_calls and tool_call_id to both the SELECT and the INSERT, ` +
      `and binds them in order. Use the exact path a/src-tauri/src/commands/sessions.rs and ` +
      `b/src-tauri/src/commands/sessions.rs. Return JSON: {"diff": "..."}`,
    schema: {
      type: 'object',
      properties: { diff: { type: 'string' } },
      required: ['diff'],
    },
    check(out) {
      const d = out?.diff;
      if (typeof d !== 'string' || !d.trim()) return { ok: false, error: 'No "diff" string in the output.' };
      const r = gitApplyCheck(d);
      if (!r.ok) return { ok: false, error: `git apply --check failed: ${r.error}` };
      if (!/tool_calls/.test(d) || !/tool_call_id/.test(d)) {
        return { ok: false, error: 'The patch applies but does not mention both tool_calls and tool_call_id.' };
      }
      return { ok: true };
    },
  },
  {
    id: 'tasklist',
    why: 'grounded paths. Models invent plausible file paths; existsSync is a free check.',
    tools: [LIST_DIR_TOOL], // only this task can be grounded by looking, so only it gets condition C
    prompt:
      `Here are six known defects in a Tauri and React application.\n\n${BUG_LIST}\n\n` +
      `The repository layout includes src/pages/, src/services/, src/stores/, src/components/, ` +
      `src-tauri/src/, and src-tauri/src/commands/.\n\n` +
      `For each defect give the single source file that must change, as a repository-relative path ` +
      `with forward slashes, and a one-line fix. Only use paths that really exist in that layout. ` +
      `Return JSON: {"items": [{"path": "...", "fix": "..."}]}`,
    schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, fix: { type: 'string' } },
            required: ['path', 'fix'],
          },
        },
      },
      required: ['items'],
    },
    check(out) {
      const items = out?.items;
      if (!Array.isArray(items)) return { ok: false, error: 'No "items" array in the output.' };
      if (items.length !== 6) return { ok: false, error: `Expected 6 items, got ${items.length}.` };
      const bad = items.filter((i) => !i?.path || !existsSync(i.path));
      if (bad.length) {
        return {
          ok: false,
          error: `These paths do not exist: ${bad.map((b) => b?.path ?? '(missing)').join(', ')}`,
        };
      }
      if (items.some((i) => !i.fix || String(i.fix).trim().length < 10)) {
        return { ok: false, error: 'Every item needs a fix line of at least 10 characters.' };
      }
      return { ok: true };
    },
  },
];

// ── conditions ────────────────────────────────────────────────────────────────

async function runBaseline(task) {
  const msg = await chat([{ role: 'user', content: task.prompt }], null);
  const parsed = scrapeJson(msg.content ?? '');
  if (parsed === null) return { pass: false, attempts: 1, reason: 'output was not parseable JSON' };
  const c = task.check(parsed);
  return { pass: c.ok, attempts: 1, reason: c.ok ? '' : c.error };
}

// Shared by conditions B and C. The only difference is whether the model is
// allowed to look at the repository before it answers.
async function runHarness(task, { withTools = false } = {}) {
  const messages = [{ role: 'user', content: task.prompt }];
  let lastError = '';
  let toolCalls = 0;

  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    if (withTools && task.tools) {
      // Let the model look first. No schema here: a schema and a tool call
      // fight over the same output slot.
      for (let step = 0; step < MAX_TOOL_STEPS; step++) {
        const msg = await chat(messages, null, task.tools);
        const calls = msg.tool_calls;
        if (!calls || calls.length === 0) {
          messages.push({ role: 'assistant', content: msg.content ?? '' });
          break;
        }
        messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: calls });
        for (const call of calls) {
          toolCalls++;
          messages.push({ role: 'tool', content: JSON.stringify(runTool(call)) });
        }
      }
      messages.push({ role: 'user', content: 'Now give the final answer as JSON.' });
    }

    const msg = await chat(messages, task.schema);
    const raw = msg.content ?? '';
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // with a schema this should not happen; record it if it does
      return { pass: false, attempts: attempt, toolCalls, reason: 'schema output failed to parse' };
    }
    const c = task.check(parsed);
    if (c.ok) return { pass: true, attempts: attempt, toolCalls, reason: '' };
    lastError = c.error;
    messages.push({ role: 'assistant', content: raw });
    messages.push({
      role: 'user',
      content:
        `That is wrong. The automatic check said: ${c.error}\n` +
        (withTools ? 'Use list_dir to confirm each path, then ' : 'Fix it and ') +
        'return the JSON again.',
    });
  }
  return { pass: false, attempts: 1 + MAX_RETRIES, toolCalls, reason: lastError };
}

// ── run ───────────────────────────────────────────────────────────────────────

console.log(`model ${MODEL}  num_ctx ${NUM_CTX}  runs ${RUNS}  ground-truth commands ${GROUND_COMMANDS.length}`);
console.log('');

const results = [];

for (const task of TASKS) {
  if (TASK_FILTER.length && !TASK_FILTER.includes(task.id)) continue;

  const conds = ['baseline', 'harness'];
  if (task.tools) conds.push('tools');

  for (const cond of conds) {
    if (COND_FILTER.length && !COND_FILTER.includes(cond)) continue;

    for (let i = 1; i <= RUNS; i++) {
      const t0 = Date.now();
      let r;
      try {
        if (cond === 'baseline') r = await runBaseline(task);
        else if (cond === 'harness') r = await runHarness(task, { withTools: false });
        else r = await runHarness(task, { withTools: true });
      } catch (e) {
        r = { pass: false, attempts: 0, toolCalls: 0, reason: `ERROR ${String(e.message).slice(0, 160)}` };
      }
      const wallMs = Date.now() - t0;
      results.push({ task: task.id, cond, run: i, ...r, wallMs });
      console.log(
        `${task.id.padEnd(9)} ${cond.padEnd(8)} run ${i}: ${r.pass ? 'PASS' : 'FAIL'}` +
          ` attempts ${r.attempts}` +
          (cond === 'tools' ? ` toolCalls ${r.toolCalls}` : '') +
          ` ${Math.round(wallMs / 1000)}s` +
          (r.pass ? '' : ` | ${r.reason}`)
      );
      await sleep(300);
    }
  }
}

const rate = (task, cond) => {
  const rows = results.filter((r) => r.task === task && r.cond === cond);
  return rows.length ? +(rows.filter((r) => r.pass).length / rows.length).toFixed(2) : null;
};

const overall = (cond) => {
  const rows = results.filter((r) => r.cond === cond);
  return rows.length ? +(rows.filter((r) => r.pass).length / rows.length).toFixed(2) : null;
};

const summary = {
  model: MODEL,
  numCtx: NUM_CTX,
  runsPerCondition: RUNS,
  measuredAt: new Date().toISOString(),
  perTask: TASKS.filter((t) => !TASK_FILTER.length || TASK_FILTER.includes(t.id)).map((t) => ({
    task: t.id,
    baseline: rate(t.id, 'baseline'),
    harness: rate(t.id, 'harness'),
    tools: rate(t.id, 'tools'),
  })),
  overallBaseline: overall('baseline'),
  overallHarness: overall('harness'),
  overallTools: overall('tools'),
};

console.log('');
console.log('--- SUMMARY ---');
console.log(JSON.stringify(summary, null, 2));
console.log('--- ROWS ---');
console.log(JSON.stringify(results, null, 2));
