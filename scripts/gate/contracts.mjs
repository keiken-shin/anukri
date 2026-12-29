// The contract exam (T11.19). 200 questions about 40 real contracts, in the
// real app. Lawyers marked the right place in each contract, so the script
// knows where the answer is. In 50 questions the contract has no answer.
//
// The contracts are CUAD v1 by The Atticus Project, CC BY 4.0. Get the file
// CUAD_v1.json from huggingface.co/datasets/theatticusproject/cuad (40 MB).
//
//   npm run app:debug          (with ANUKRI_DATA_DIR on an empty folder)
//   node scripts/gate/contracts.mjs <CUAD_v1.json> <out.json>
//
// GATE_MODEL picks the model. GATE_FROM and GATE_TO pick a part of the
// questions. It goes on where <out.json> stops. Whether an answer is right is
// for a person to say: read `answer` beside `gold`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const [cuad, out] = process.argv.slice(2);
if (!out) {
  console.error('usage: node scripts/gate/contracts.mjs <CUAD_v1.json> <out.json>');
  process.exit(2);
}
const MODEL = process.env.GATE_MODEL || 'qwen3.5:9b';
const CONTRACTS = 40;

const ASK = {
  'Governing Law': 'Which law governs this contract?',
  'Expiration Date': 'When does this contract end, or how long does it run?',
  'Renewal Term': 'What happens when the first term ends? Is the contract renewed, and for how long?',
  'Notice Period To Terminate Renewal': 'How much notice must a party give to stop the renewal?',
  'Termination For Convenience': 'Can a party end this contract without a reason, and with how much notice?',
  'Cap On Liability': 'Is there an upper limit on what a party must pay for damage? What is it?',
  Insurance: 'What insurance must a party have, and for how much?',
  'Minimum Commitment': 'Is there a minimum that a party must buy, pay or deliver? How much?',
  'Audit Rights': 'Who may check the books or records, and how often or with how much notice?',
  'Warranty Duration': 'How long does the warranty last?',
  'Anti-Assignment': 'May a party hand this contract over to somebody else?',
  'Post-Termination Services': 'What must the parties still do after the contract ends?',
  'Non-Compete': 'Is a party not allowed to compete? Where, and for how long?',
  'Revenue/Profit Sharing': 'Must one party share income with the other? How much?',
  'Agreement Date': 'What is the date of this contract?',
};

const tidy = (t) => t.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');

/** The same choice each time: spread over the whole set, by length and order only. */
function questions() {
  const all = JSON.parse(readFileSync(cuad, 'utf8')).data.map((d) => ({ title: d.title, text: tidy(d.paragraphs[0].context), qas: d.paragraphs[0].qas }));
  const fit = all.filter((c) => c.text.length > 12_000 && c.text.length < 90_000);
  const step = Math.floor(fit.length / CONTRACTS);
  const kinds = Object.keys(ASK), used = Object.fromEntries(kinds.map((k) => [k, 0]));
  const rows = [];
  for (let i = 0; i < CONTRACTS; i++) {
    const c = fit[i * step];
    const about = kinds.map((k) => [k, c.qas.find((q) => q.question.includes(`"${k}"`))]);
    // The kinds that were asked least come first. One or two of five have no answer.
    const pick = (none, n) => about.filter(([k, q]) => q.is_impossible === none && !rows.some((r) => r.contract === i && r.kind === k)).sort((a, b) => used[a[0]] - used[b[0]]).slice(0, n);
    const some = pick(false, i % 4 === 0 ? 3 : 4), none = pick(true, 5 - some.length);
    for (const [kind, q] of [...some, ...none]) {
      used[kind]++;
      rows.push({ contract: i, title: c.title, kind, ask: ASK[kind], gold: q.answers.map((a) => tidy(a.text)) });
    }
  }
  return { rows, text: (i) => fit[i * step].text };
}

const { rows, text } = questions();
const results = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : [];
const from = +(process.env.GATE_FROM ?? 0), to = +(process.env.GATE_TO ?? rows.length);
if (process.env.GATE_DRY) {
  console.log(rows.length, 'questions,', rows.filter((r) => !r.gold.length).length, 'without an answer');
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.ANUKRI_DEBUG_PORT ?? '9223'}`);
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => /\/\/(localhost:\d+|tauri\.localhost)\//.test(p.url()));
if (!page) throw new Error('Could not find the app. Start it with: npm run app:debug');
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const endpoint = (await call('get_setting', { key: 'ollama_host' })) || 'http://127.0.0.1:11434';
await call('set_setting', { key: 'auto_remember', value: 'false' });

async function workspace(i) {
  const name = `GATE contract ${i}`;
  const old = (await call('get_projects')).find((p) => p.name === name);
  if (old) return old.id;
  const { id } = await call('create_project', { input: { name, isolated: true } });
  const file = `${rows.find((r) => r.contract === i).title.slice(0, 60)}.txt`, bytes = [...Buffer.from(text(i))];
  const objectId = await call('store_object', { data: bytes });
  const f = await call('create_project_file', { input: { project_id: id, name: file, ext: 'txt', size: bytes.length, object_id: objectId } });
  const d = await call('index_document', { objectId, name: file, owner: id });
  if (d.status !== 'ready') throw new Error(`${file}: ${d.error}`);
  await call('update_project_file_mode', { id: f.id, mode: 'search' });
  return id;
}

for (let i = from; i < to; i++) {
  const r = rows[i];
  if (results.some((x) => x.i === i)) continue;
  const project = await workspace(r.contract);
  const chat = await call('create_session', { input: { title: 'GATE', model_id: MODEL, project_id: project } });
  const m = await call('create_message', { input: { session_id: chat.id, role: 'user', content: r.ask } });
  const start = Date.now();
  const runId = await call('start_run', {
    input: { session_id: chat.id, model_id: MODEL, messages: [{ role: 'user', content: r.ask }], parent_message_id: m.id, tool_names: [], endpoint, num_ctx: 32768, step_cap: null },
  });
  while ((await call('get_run', { runId })).status === 'running') {
    if (Date.now() - start > 180_000) await call('cancel_run', { runId });
    await sleep(250);
  }
  const said = (await call('get_messages', { sessionId: chat.id })).filter((x) => x.role === 'assistant');
  const answer = (said.filter((x) => x.content).pop()?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const sources = JSON.parse([...said].reverse().find((x) => x.sources)?.sources ?? '[]');
  const check = await call('check_sources', { text: answer, sources });
  results.push({ i, session: chat.id, model: MODEL, seconds: Math.round((Date.now() - start) / 1000), ...r, answer, sources, check });
  writeFileSync(out, JSON.stringify(results));
  await call('delete_session', { id: chat.id });
}
console.log(`${results.length} answers in ${out}`);
process.exit(0);
