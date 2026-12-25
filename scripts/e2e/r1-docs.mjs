// Release R1 end-to-end check: confidential documents, read and searched.
//
// Drives the real app over WebView2 CDP, with the real database, the real
// chat model and the real embedding model. Proves:
//
//   1. a 60-page PDF, a Word file and a workbook are read, cut and embedded
//   2. a question about one fact on page 37 is answered from that page, cited
//   3. a short file goes in whole, and a fact from it is answered
//   4. a file kept out of automatic search is found by the search tool
//   5. a long document attached in a chat is searched in that chat
//   6. a question the documents do not cover adds no passages
//   7. deleting a chat or a project deletes its documents
//
// Make the files first:
//   python scripts/e2e/make-fixtures.py <folder>
//   node scripts/e2e/r1-docs.mjs <folder>
// Everything is tagged E2E-R1 and removed at the end.

const { chromium } = await import('playwright');
const { readFileSync } = await import('node:fs');

const TAG = 'E2E-R1';
const MODEL = process.env.E2E_MODEL || 'qwen3.8:27b';
const EMBED = 'qwen3-embedding:0.6b';
// The check on the search numbers asks Ollama itself, also when the chat model is somewhere else.
const EMBED_AT = 'http://127.0.0.1:11434';
const ENDPOINT = process.env.E2E_ENDPOINT || 'http://127.0.0.1:11434';
const DIR = process.argv[2];
if (!DIR) {
  console.error('usage: node scripts/e2e/r1-docs.mjs <fixtures folder>');
  process.exit(2);
}
const PDF = 'HP-400 Maintenance Manual.pdf';
const DOCX = 'HP-400 Commissioning Report.docx';
const XLSX = 'HP-400 Spare Parts.xlsx';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail) console.log(`        ${detail}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const visible = (s) => (s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
if (!page) {
  console.error('Could not find the app page.');
  process.exit(2);
}
const call = (cmd, args = {}) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

async function waitForRun(runId, timeoutMs = 600000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await call('get_run', { runId });
    if (last && last.status !== 'running') return last;
    await sleep(2000);
  }
  return last;
}

async function ask(sessionId, content, toolNames = [], attachments) {
  const userMsg = await call('create_message', {
    input: { session_id: sessionId, role: 'user', content, attachments },
  });
  // What the chat page sends: the message with its attachments' text added.
  let text = content;
  for (const a of attachments ? JSON.parse(attachments) : []) {
    text += `\n\n--- Attachment: ${a.name} ---\n${await call('document_for_prompt', { objectId: a.objectId })}`;
  }
  const runId = await call('start_run', {
    input: {
      session_id: sessionId,
      model_id: MODEL,
      messages: [{ role: 'user', content: text }],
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
  const report = await call('get_context_report', { sessionId });
  const docs = report?.sections?.find((s) => s.kind === 'documents');
  return { run, steps, answer, report, docs };
}

async function embed(texts) {
  const r = await fetch(`${EMBED_AT}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: EMBED, input: texts }),
  });
  return (await r.json()).embeddings;
}
const cos = (a, b) => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return d / Math.sqrt(x * y);
};
const instruct = (q) => `Instruct: Given a question, retrieve the passages of a document that answer it\nQuery: ${q}`;

const created = { projectId: null, files: [], objects: [], sessions: [] };
const store = async (name) => {
  const bytes = readFileSync(`${DIR}/${name}`);
  const id = await call('store_object', { data: Array.from(bytes) });
  created.objects.push(id);
  return { id, size: bytes.length };
};

try {
  // ── 0. how far apart matches and non-matches score ─────────────────────────
  {
    const [match, other, offTopic] = await embed([
      instruct('How often must the main cylinder seal be replaced?'),
      instruct('What is the response time of the light curtain?'),
      instruct('What is the capital of France?'),
    ]);
    const [p37] = await embed([
      'Replace the main cylinder seal every 1,800 operating hours using seal kit HK-7731. Bleed the cylinder twice after fitting.',
    ]);
    console.log(
      `        scores vs the page-37 passage: matching ${cos(match, p37).toFixed(3)}, ` +
        `other topic ${cos(other, p37).toFixed(3)}, off topic ${cos(offTopic, p37).toFixed(3)}`
    );
  }

  // ── 1. read the files ─────────────────────────────────────────────────────
  const project = await call('create_project', { input: { name: `${TAG} project` } });
  created.projectId = project.id;
  const read = {};
  for (const name of [PDF, DOCX, XLSX]) {
    const o = await store(name);
    const file = await call('create_project_file', {
      input: { project_id: project.id, name, ext: name.split('.').pop(), size: o.size, object_id: o.id },
    });
    created.files.push(file.id);
    const t0 = Date.now();
    try {
      read[name] = { ...(await call('index_document', { objectId: o.id, name, owner: project.id })), ms: Date.now() - t0, fileId: file.id };
    } catch (e) {
      read[name] = { status: 'failed', error: String(e), fileId: file.id };
    }
  }
  const pdf = read[PDF], docx = read[DOCX], xlsx = read[XLSX];
  check('the 60-page PDF is read page by page', pdf.status === 'ready' && pdf.pages === 60 && pdf.chunks >= 60,
    `status=${pdf.status} pages=${pdf.pages} chunks=${pdf.chunks} chars=${pdf.chars} in ${pdf.ms} ms ${pdf.error || ''}`);
  check('the Word file is read', docx.status === 'ready' && docx.chars > 200, `status=${docx.status} chars=${docx.chars} ${docx.error || ''}`);
  check('the workbook is read, one page per sheet', xlsx.status === 'ready' && xlsx.pages === 2, `status=${xlsx.status} sheets=${xlsx.pages} ${xlsx.error || ''}`);
  const docxText = await call('get_document_text', { objectId: (await call('get_documents', { owner: project.id })).find((d) => d.name === DOCX).object_id });
  check('Word headings keep their level', /^# HP-400 Commissioning Report$/m.test(docxText) && /^## Test 3$/m.test(docxText), docxText.slice(0, 120).replace(/\n/g, ' / '));

  // What the files tab does: the long PDF is searched, the rest go in whole.
  await call('update_project_file_mode', { id: pdf.fileId, mode: 'search' });

  // ── 2. a fact from page 37 ────────────────────────────────────────────────
  const s1 = await call('create_session', { input: { title: `${TAG} manual`, model_id: MODEL, project_id: project.id } });
  created.sessions.push(s1.id);
  const q1 = await ask(s1.id, 'How often must the main cylinder seal be replaced, and with which kit? Say which page you used.');
  check('the run finished', q1.run?.status === 'done', `status=${q1.run?.status}`);
  check('passages from the documents went into the prompt', q1.docs?.included && q1.docs.tokens > 0,
    (q1.report?.sections || []).map((s) => `${s.kind}:${s.included ? 'in' : 'out'}:${s.tokens}${s.dropped_reason ? ' (' + s.dropped_reason + ')' : ''}`).join(' '));
  check('the answer has the fact from page 37', /1[,.]?800/.test(q1.answer) && /HK-7731/i.test(q1.answer), q1.answer.slice(0, 300));
  check('the answer cites page 37', /\b37\b/.test(q1.answer), '');
  check('the PDF is not also sent whole', !(q1.report?.sections || []).some((s) => s.kind === 'files' && s.tokens > 20000), '');

  // ── 3. a short file goes in whole ─────────────────────────────────────────
  const q2 = await ask(s1.id, 'What does seal kit HK-7731 cost, and who was the commissioning engineer?');
  check('the price comes from the workbook and the name from the Word file',
    /412[.,]5/.test(q2.answer) && /Varga/i.test(q2.answer), q2.answer.slice(0, 300));

  // ── 4. a file kept out of automatic search is found by the tool ───────────
  await call('update_project_file_mode', { id: pdf.fileId, mode: 'reference' });
  const s2 = await call('create_session', { input: { title: `${TAG} tool`, model_id: MODEL, project_id: project.id } });
  created.sessions.push(s2.id);
  // No tools switched on: with documents present the search tool is on anyway.
  const q3 = await ask(s2.id, 'Search the documents for the minimum safety distance of the light curtain, then answer.', []);
  const toolSteps = q3.steps.filter((s) => s.tool_name === 'search_documents');
  check('no passages are added automatically from a reference file', !q3.docs?.included, '');
  check('the model searched with the tool, and it worked', toolSteps.length > 0 && toolSteps.every((s) => s.status === 'ok'),
    toolSteps.map((s) => `${s.status} ${s.detail || ''}`).join(' | ') || 'no tool call');
  check('the answer has the fact from page 52', /420\s*mm/i.test(q3.answer), q3.answer.slice(0, 300));

  // ── 5. a long document attached in a chat ─────────────────────────────────
  const s3 = await call('create_session', { input: { title: `${TAG} attachment`, model_id: MODEL } });
  created.sessions.push(s3.id);
  const att = await store(PDF);
  const attDoc = await call('index_document', { objectId: att.id, name: PDF, owner: null });
  await call('claim_documents', { owner: s3.id, objectIds: [att.id] });
  const owned = await call('get_documents', { owner: s3.id });
  check('an attached document belongs to its chat once sent', attDoc.owner === '' && owned.length === 1, `owner before: "${attDoc.owner}"`);
  const note = await call('document_for_prompt', { objectId: att.id });
  check('a long attachment is not pasted whole into the message', note.length < 500 && /too long/.test(note), note);
  const q4 = await ask(s3.id, 'What is the setting of the main relief valve?', [],
    JSON.stringify([{ id: 'a1', type: 'document', name: PDF, objectId: att.id }]));
  check('the attachment is searched in its chat', q4.docs?.included && /330\s*bar/i.test(q4.answer), q4.answer.slice(0, 300));

  // ── 6. an unrelated question adds nothing ─────────────────────────────────
  const q5 = await ask(s3.id, 'Unrelated question: what is the capital of France? One word.');
  check('an off-topic question adds no passages', !q5.docs?.included,
    q5.docs ? `${q5.docs.tokens} tokens added` : 'no documents section');

  // ── 7. deleting removes the documents ─────────────────────────────────────
  await call('delete_session', { id: s3.id });
  created.sessions = created.sessions.filter((s) => s !== s3.id);
  check('deleting a chat deletes its documents', (await call('get_documents', { owner: s3.id })).length === 0, '');
  await call('delete_project', { id: project.id });
  check('deleting a project deletes its documents', (await call('get_documents', { owner: project.id })).length === 0, '');
  created.projectId = null;
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
} finally {
  try {
    for (const s of created.sessions) await call('delete_session', { id: s });
    if (created.projectId) await call('delete_project', { id: created.projectId });
    for (const o of created.objects) await call('delete_object', { id: o });
  } catch (e) {
    console.error('cleanup failed:', e);
  }
}

console.log('\n--- SUMMARY ---');
const failed = results.filter((r) => !r.pass);
console.log(`${results.length - failed.length}/${results.length} passed`);
for (const f of failed) console.log(`  - ${f.name}${f.detail ? ': ' + f.detail : ''}`);
process.exit(failed.length ? 1 : 0);
