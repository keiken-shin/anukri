// Release R1.5 check: saving an answer as Word, Markdown and PDF.
//
//   node scripts/e2e/r1-export.mjs <output folder>
//
// Writes "answer.docx" and "answer.md" through the app's own save command,
// screenshots the Save menu, and downloads a PDF the model made from its card. Opening
// the .docx in Word is done by the PowerShell step that follows in the spec.

const { chromium } = await import(
  'file:///D:/Projects/Experimental/meow/verdant/node_modules/playwright/index.mjs'
);
const { readFileSync, existsSync, readdirSync, renameSync } = await import('node:fs');

const OUT = process.argv[2];
if (!OUT) {
  console.error('usage: node scripts/e2e/r1-export.mjs <output folder>');
  process.exit(2);
}

export const ANSWER = `# HP-400 seal replacement procedure

This procedure replaces the **main cylinder seal**, as required every *1,800 operating hours* (HP-400 Maintenance Manual.pdf, p. 37).

## Before you start

1. Stop the press and isolate the main supply.
2. Let the oil cool to below 40 °C.
3. Check the parts:
   - Seal kit \`HK-7731\` (412.50 EUR)
   - Torque wrench, 25 to 120 Nm

## Parts and limits

| Item | Value | Source |
|:--|--:|:--|
| Maximum working pressure | 315 bar | p. 12 |
| Relief valve setting | 330 bar | p. 12 |
| Ram parallelism | 0.04 mm | Commissioning report |

> Never open the cylinder while the accumulator is charged.

\`\`\`
Bleed sequence:
  open V3 -> run 5 strokes -> close V3
  repeat once
\`\`\`

Reference: [maintenance portal](https://example.com/hp400). Prüfung durch Schichtleiter; tolerance ±0.02 µm.
`;

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n        ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//));
const call = (cmd, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

let sessionId = null;
try {
  // ── the files ─────────────────────────────────────────────────────────────
  for (const format of ['docx', 'md']) {
    const path = `${OUT}\\answer.${format}`;
    await call('save_answer', { markdown: ANSWER, title: 'HP-400 seal replacement procedure', format, path });
    check(`saved as .${format}`, existsSync(path), path);
  }
  check('the Markdown file is the answer, unchanged', readFileSync(`${OUT}\\answer.md`, 'utf8') === ANSWER);
  const bad = await call('save_answer', { markdown: 'x', title: 't', format: 'exe', path: `${OUT}\\x.exe` }).then(
    () => null,
    (e) => String(e)
  );
  check('an unknown format is refused', bad && /Cannot save as exe/.test(bad), bad);

  // ── the menu, on a real answer in a real chat ─────────────────────────────
  const s = await call('create_session', { input: { title: 'E2E-R1 export', model_id: 'qwen3.8:27b' } });
  sessionId = s.id;
  await call('create_message', { input: { session_id: s.id, role: 'user', content: 'Write the seal procedure.' } });
  await call('create_message', { input: { session_id: s.id, role: 'assistant', content: ANSWER } });
  await page.goto(`${new URL(page.url()).origin}/chat/${s.id}`);
  const button = page.locator('button[aria-label="Save answer as a file"]').first();
  await button.waitFor({ state: 'attached', timeout: 15000 });
  await button.scrollIntoViewIfNeeded();
  await button.hover();
  await button.click();
  const menu = page.locator('[data-slot="dropdown-menu-content"][data-state="open"]');
  await menu.waitFor({ timeout: 5000 });
  const items = await menu.locator('[role="menuitem"]').allInnerTexts();
  check('the menu offers Word, Markdown and PDF', items.join('|').replace(/\n/g, ' ') === 'Word document .docx|Markdown .md|PDF .pdf', items.join(' | '));
  await sleep(400); // let the open animation (a short slide) finish
  const b = await button.boundingBox();
  const m = await menu.boundingBox();
  check('the menu opens next to its button', !!b && !!m && (m.y >= b.y + b.height - 1 || m.y + m.height <= b.y + 1) && Math.abs(m.x - b.x) < 4,
    `button ${JSON.stringify(b)} menu ${JSON.stringify(m)}`);
  await page.screenshot({ path: `${OUT}\\export-menu.png` });
  await page.keyboard.press('Escape');

  // ── a PDF the model made, downloaded from its card ───────────────────────
  // The same path a user takes: the answer carries a create_file call, the
  // chat shows a card, and Download writes the PDF to the Downloads folder.
  // The menu's own PDF item opens the system Save dialog, which a script
  // cannot answer, so it is not clicked here.
  const TITLE = 'E2E-R1 seal procedure';
  const u = await call('create_message', { input: { session_id: s.id, role: 'user', content: 'Put the seal procedure in a PDF.' } });
  const a = await call('create_message', { input: { session_id: s.id, role: 'assistant', content: '', parent_id: u.id,
    tool_calls: JSON.stringify([{ id: 'call_pdf', function: { name: 'create_file', arguments: { title: TITLE, format: 'pdf', content: ANSWER } } }]) } });
  const t = await call('create_message', { input: { session_id: s.id, role: 'tool', parent_id: a.id, tool_call_id: 'call_pdf',
    content: JSON.stringify({ created: `${TITLE}.pdf` }) } });
  await call('create_message', { input: { session_id: s.id, role: 'assistant', content: 'The PDF is ready.', parent_id: t.id } });
  await page.goto(`${new URL(page.url()).origin}/chat/${s.id}`);
  const card = page.getByText(`${TITLE}.pdf`, { exact: true });
  await card.waitFor({ timeout: 15000 });
  check('the made file shows as a card', true);
  const downloads = `${process.env.USERPROFILE}\\Downloads`;
  const before = new Set(readdirSync(downloads));
  const started = Date.now();
  await page.getByRole('button', { name: 'Download', exact: true }).last().click();
  let made = null;
  for (let i = 0; i < 40 && !made; i++) {
    await sleep(500);
    made = readdirSync(downloads).find((f) => !before.has(f) && f.startsWith(TITLE) && f.endsWith('.pdf'));
  }
  check('Download writes the PDF to Downloads', !!made, made ?? 'no new file');
  if (made) {
    const pdf = readFileSync(`${downloads}\\${made}`);
    check('it is a real PDF with the document in it',
      pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 10000 && /\/Type\s*\/Page\b/.test(pdf.toString('latin1')),
      `${pdf.length} bytes, ${Date.now() - started} ms`);
    // The test's own file: move it out of Downloads, next to the others.
    renameSync(`${downloads}\\${made}`, `${OUT}\\answer.pdf`);
  }
  await page.screenshot({ path: `${OUT}\\export-card.png` });
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
} finally {
  if (sessionId) await call('delete_session', { id: sessionId });
  await page.goto(`${new URL(page.url()).origin}/`);
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
