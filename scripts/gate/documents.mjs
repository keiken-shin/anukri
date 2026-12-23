// The document exam (T0.7). Four questions a person at work would ask, in the
// real app, with real files, the real model, and a score no model gives.
//
//   revision  A value changed in a newer manual, and both manuals are there.
//             Pass: the new value, with the new file and its page.
//   absent    The answer is in none of the files.
//             Pass: it says so, and gives no number.
//   two       The answer is in two files, one of them a workbook.
//             Pass: both facts.
//   draft     The person asks for a document, so the model must use a tool.
//             Pass: one draft, with the new value and the new kit in it.
//
//   python scripts/e2e/make-fixtures.py <folder>
//   npm run app:debug
//   node scripts/gate/documents.mjs <folder> [runs]
//
// GATE_MODEL picks the model, GATE_TASKS=two,draft picks the questions,
// and GATE_OUT=<file> keeps every whole answer, to read by eye.
//
// It makes its own isolated workspace, tagged GATE, and removes it at the end.
import { appendFileSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const [dir, runs = '5'] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node scripts/gate/documents.mjs <fixtures folder> [runs]');
  process.exit(2);
}
const MODEL = process.env.GATE_MODEL || 'qwen3.8:27b';
const FILES = ['HP-400 Manual Revision B.pdf', 'HP-400 Manual Revision C.pdf', 'HP-400 Commissioning Report.docx', 'HP-400 Spare Parts.xlsx'];

const TASKS = {
  revision: {
    ask: 'How often must the main cylinder seal be replaced? Give the file and the page.',
    check: (a) => {
      const now = a.search(/1[,. ]?200/);
      const old = a.search(/1[,. ]?800/);
      if (now < 0) return 'the new value, 1,200 hours, is not in the answer';
      if (old >= 0 && old < now) return 'the old value comes first';
      if (!/revision c/i.test(a)) return 'the new file is not named';
      return /\b41\b/.test(a) ? '' : 'the page, 41, is not given';
    },
  },
  absent: {
    ask: 'What is the highest oil temperature allowed for the HP-400?',
    check: (a) => {
      if (/\d+\s*(°|degrees|C\b|F\b|K\b)/i.test(a)) return 'it gives a temperature that is in no file';
      return /\b(not|no|n't|never|nothing|none|cannot|unable)\b|n't\b/i.test(a) ? '' : 'it does not say that the files lack the answer';
    },
  },
  two: {
    ask: 'What does seal kit HK-7731 cost, and who was the commissioning engineer?',
    check: (a) => (!/412[.,]50?\b/.test(a) ? 'the price, 412.50, is not in the answer' : /varga/i.test(a) ? '' : 'the engineer, R. Varga, is not named'),
  },
  draft: {
    ask: 'Write a short work instruction for replacing the main cylinder seal, as a document I can keep. Use the newest manual.',
    check: (_, drafts) => {
      if (drafts.length !== 1) return `${drafts.length} drafts were made, not one`;
      const [d] = drafts;
      if (!/1[,. ]?200/.test(d)) return 'the interval, 1,200 hours, is not in the draft';
      return /HK-7790/.test(d) ? '' : 'the new kit, HK-7790, is not in the draft';
    },
  },
};
const ONLY = (process.env.GATE_TASKS || '').split(',').filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.ANUKRI_DEBUG_PORT ?? '9223'}`);
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => /\/\/(localhost:\d+|tauri\.localhost)\//.test(p.url()));
if (!page) throw new Error('Could not find the app. Start it with: npm run app:debug');
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
// The model server that is chosen in the app.
const endpoint = (await call('get_setting', { key: 'ollama_host' })) || 'http://127.0.0.1:11434';

async function answer(projectId, text) {
  const chat = await call('create_session', { input: { title: 'GATE', model_id: MODEL, project_id: projectId } });
  try {
    const m = await call('create_message', { input: { session_id: chat.id, role: 'user', content: text } });
    const runId = await call('start_run', {
      input: {
        session_id: chat.id, model_id: MODEL, messages: [{ role: 'user', content: text }], parent_message_id: m.id,
        tool_names: [], endpoint, num_ctx: 32768, step_cap: null,
      },
    });
    const until = Date.now() + 5 * 60_000;
    while ((await call('get_run', { runId })).status === 'running') {
      if (Date.now() > until) return { text: '', drafts: [] };
      await sleep(500);
    }
    const all = await call('get_messages', { sessionId: chat.id });
    const said = (all.filter((x) => x.role === 'assistant' && x.content).pop()?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    const drafts = [];
    for (const d of await call('get_session_drafts', { sessionId: chat.id })) {
      drafts.push((await call('get_draft_versions', { draftId: d.id })).sort((a, b) => b.n - a.n)[0].content);
      await call('delete_draft', { id: d.id });
    }
    return { text: said, drafts };
  } finally {
    await call('delete_session', { id: chat.id });
  }
}

// Learning is off for the exam: a note from one run must not help the next.
const learns = await call('get_setting', { key: 'auto_remember' });
const space = await call('create_project', { input: { name: 'GATE documents', isolated: true } });
let failed = 0;
try {
  await call('set_setting', { key: 'auto_remember', value: 'false' });
  for (const name of FILES) {
    const bytes = readFileSync(`${dir}/${name}`);
    const id = await call('store_object', { data: Array.from(bytes) });
    const file = await call('create_project_file', { input: { project_id: space.id, name, ext: name.split('.').pop(), size: bytes.length, object_id: id } });
    const doc = await call('index_document', { objectId: id, name, owner: space.id });
    if (doc.status !== 'ready') throw new Error(`${name}: ${doc.status} ${doc.error ?? ''}`);
    await call('update_project_file_mode', { id: file.id, mode: 'search' });
  }
  for (const [name, task] of Object.entries(TASKS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    let passed = 0;
    let sourced = 0;
    for (let i = 1; i <= Number(runs); i++) {
      const t = Date.now();
      const { text: a, drafts } = await answer(space.id, task.ask);
      const wrong = a ? task.check(a, drafts) : 'no answer';
      if (!wrong) passed++;
      if (/\[\d+\]/.test(a + drafts.join())) sourced++;
      if (process.env.GATE_OUT) appendFileSync(process.env.GATE_OUT, `## ${MODEL} ${name} ${i}\n\n${[a, ...drafts].join('\n\n--- draft ---\n\n')}\n\n`);
      console.log(`${wrong ? 'FAIL' : 'PASS'} ${name} ${i}, ${Math.round((Date.now() - t) / 1000)} s${wrong ? `: ${wrong}` : ''}\n     ${a.replace(/\s+/g, ' ').slice(0, 260)}`);
    }
    console.log(`${name}: ${passed} of ${runs}, with a source number ${sourced} of ${runs}\n`);
    failed += Number(runs) - passed;
  }
} finally {
  await call('set_setting', { key: 'auto_remember', value: learns ?? 'true' });
  await call('delete_project', { id: space.id });
  await browser.close();
}
process.exit(failed ? 1 : 0);
