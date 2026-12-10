// Release R1.5 check: saving an answer as Word, Markdown and PDF.
//
//   node scripts/e2e/r1-export.mjs <output folder>
//
// Writes "answer.docx" and "answer.md" through the app's own save command,
// and screenshots the Save menu and the print layout used for PDF. Opening
// the .docx in Word is done by the PowerShell step that follows in the spec.

const { chromium } = await import(
  'file:///D:/Projects/Experimental/meow/verdant/node_modules/playwright/index.mjs'
);
const { readFileSync, existsSync } = await import('node:fs');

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
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('localhost:1420'));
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
  await page.goto(`http://localhost:1420/chat/${s.id}`);
  const button = page.locator('button[aria-label="Save answer as a file"]').first();
  await button.waitFor({ state: 'attached', timeout: 15000 });
  await button.scrollIntoViewIfNeeded();
  await button.hover();
  await button.click();
  const menu = page.locator('[popover]:popover-open[role="menu"]');
  await menu.waitFor({ timeout: 5000 });
  const items = await menu.locator('[role="menuitem"]').allInnerTexts();
  check('the menu offers Word, Markdown and PDF', items.join('|').replace(/\n/g, ' ') === 'Word document .docx|Markdown .md|PDF print', items.join(' | '));
  const b = await button.boundingBox();
  const m = await menu.boundingBox();
  check('the menu opens next to its button', !!b && !!m && m.y >= b.y + b.height - 1 && Math.abs(m.x - b.x) < 4,
    `button ${JSON.stringify(b)} menu ${JSON.stringify(m)}`);
  await page.screenshot({ path: `${OUT}\\export-menu.png` });
  await page.keyboard.press('Escape');

  // ── the print layout used for PDF ─────────────────────────────────────────
  // window.print() would open the system dialog and block the page, so it is
  // replaced for the check; the layout is what print media shows.
  await page.evaluate(async (md) => {
    window.print = () => {};
    const mod = await import('/src/components/chat/SaveAnswerMenu.tsx');
    mod.printAnswer(md, 'HP-400 seal replacement procedure');
  }, ANSWER);
  check('printing sets the PDF file name from the answer', (await page.title()) === 'HP-400 seal replacement procedure', await page.title());
  await page.emulateMedia({ media: 'print' });
  await sleep(300);
  const visibleText = await page.evaluate(() => document.body.innerText);
  check('only the answer is printed, not the app around it',
    /seal replacement procedure/.test(visibleText) && !/New Chat/.test(visibleText) && !/Save answer/.test(visibleText),
    visibleText.slice(0, 120).replace(/\n/g, ' / '));
  await page.screenshot({ path: `${OUT}\\export-print.png`, fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  check('after printing, the print copy is removed', (await page.locator('#print-root').count()) === 0);
} catch (e) {
  check('the script ran to the end', false, String(e && e.stack ? e.stack : e));
} finally {
  if (sessionId) await call('delete_session', { id: sessionId });
  await page.goto('http://localhost:1420/');
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
