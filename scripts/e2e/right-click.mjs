// The right-click menus and the side bar (T11.46, T11.47, T11.48), in the real app.
// Start it with `npm run app:debug` and ANUKRI_DATA_DIR set to a test folder.
// Run: node scripts/e2e/right-click.mjs [folder for pictures]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const OUT = process.argv[2] ?? 'right-click';
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `\n        ${detail}`}`);
  if (!ok) failed++;
};
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.ANUKRI_DEBUG_PORT ?? 9223}`);
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => /localhost:1420/.test(p.url()));
page.setDefaultTimeout(5000);
const call = (c, a = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const shot = async (name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
};
const menu = page.locator('[role=menu]');
const items = async () => (await menu.count()) ? (await menu.locator('[role^=menuitem]').allInnerTexts()).map((t) => t.split('\n')[0].trim()) : [];
const close = async () => {
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
};
const rightClick = async (x, y) => {
  await page.mouse.click(x, y, { button: 'right' });
  await page.waitForTimeout(250);
};
const middle = async (locator) => {
  const b = await locator.boundingBox();
  return [b.x + b.width / 3, b.y + b.height / 2, b];
};
/** The menu's corner stands at the pointer. */
const atPointer = async (x, y) => {
  const b = await menu.boundingBox();
  return Math.abs(b.x - x) < 12 && Math.min(Math.abs(b.y - y), Math.abs(b.y + b.height - y)) < 34;
};

// ── something to click on ────────────────────────────────────────────────────
if ((await call('get_projects')).length === 0) {
  for (const name of ['Garden plan', 'Pump station']) await call('create_project', { input: { name, description: '', isolated: false } });
}
// Chats outside a workspace: the others can be folded away.
if ((await call('get_sessions')).filter((s) => !s.project_id).length < 3) {
  const [{ id }] = await call('get_projects');
  for (const [title, project_id] of [['Tomatoes and basil', id], ['Water for the beds', id], ['A long name of a chat that does not fit in the side bar', null], ['Holiday list', null], ['Compare two contracts', null]])
    await call('create_session', { input: { title, model_id: null, project_id } });
}
await page.goto('http://localhost:1420/chat');
await page.reload();
await page.locator('textarea').first().waitFor();
await page.locator('[data-slot=sidebar-container] button[data-chat]').first().waitFor();
await page.evaluate(() => {
  // A pretend clipboard: the one of the person stays as it is.
  window.board = 'pasted words';
  navigator.clipboard.writeText = async (t) => void (window.board = t);
  window.realRead = navigator.clipboard.read.bind(navigator.clipboard);
  navigator.clipboard.read = async () => [new ClipboardItem({ 'text/plain': new Blob([window.board], { type: 'text/plain' }) })];
  window.shown = 0;
  window.addEventListener('contextmenu', (e) => setTimeout(() => !e.defaultPrevented && window.shown++));
});

// ── the side bar ─────────────────────────────────────────────────────────────
const bar = page.locator('[data-slot=sidebar-container]');
const chat = bar.locator('button[data-chat]').first();
let [x, y, box] = await middle(chat);
await rightClick(x, y);
check('a chat has its menu, at the pointer', (await items()).includes('Rename') && (await atPointer(x, y)), (await items()).join(', '));
await shot('chat-row');
await close();
const size = (l) => l.evaluate((e) => getComputedStyle(e).fontSize);
check('a chat is smaller than the places above it', (await size(chat)) === '13px' && box.height === 28 && (await size(bar.getByRole('button', { name: 'Drafts' }))) === '14px', `${await size(chat)}, ${box.height} high`);
check('no "Workspaces" heading', (await bar.locator('[data-slot=sidebar-group-label]').allInnerTexts()).every((t) => t !== 'Workspaces'));
const place = bar.locator('[aria-label=Workspaces] button').first();
if (await place.count()) {
  [x, y] = await middle(place);
  await rightClick(x, y);
  check('a workspace has its menu', (await items()).includes('New chat here') && (await atPointer(x, y)), (await items()).join(', '));
  await close();
}
[x, y] = await middle(bar.getByRole('button', { name: 'Drafts' }));
await rightClick(x, y);
check('the rest of the side bar has a menu', (await items()).join() === 'New chat,Incognito chat,New workspace,Search,Hide the side bar' && (await atPointer(x, y)), (await items()).join(', '));
await shot('side-bar');
await menu.getByText('New workspace').click();
await page.getByRole('dialog').waitFor();
check('"New workspace" opens its window', (await page.getByRole('dialog').innerText()).includes('New workspace'));
await page.keyboard.press('Escape');
await page.getByRole('dialog').waitFor({ state: 'detached' });

// ── text ─────────────────────────────────────────────────────────────────────
await page.evaluate(() => document.querySelector('[data-slot=sidebar-container] button').click());
const field = page.locator('textarea').first();
await field.waitFor();
await field.fill('one two three');
// On the second word: a double click marks it, and a right-click on it keeps it.
[x, y] = await field.evaluate((e) => {
  const [b, c] = [e.getBoundingClientRect(), getComputedStyle(e)];
  const pen = Object.assign(document.createElement('canvas').getContext('2d'), { font: c.font });
  return [b.x + parseFloat(c.paddingLeft) + pen.measureText('one tw').width, b.y + parseFloat(c.paddingTop) + 10];
});
await page.mouse.dblclick(x, y);
await field.evaluate((e) => e.setSelectionRange(4, 7));
await rightClick(x, y);
check('a text field has Cut, Copy, Paste, at the pointer', (await items()).join() === 'Cut,Copy,Paste,Select all' && (await atPointer(x, y)), (await items()).join(', '));
await shot('text');
await menu.getByText('Cut').click();
await page.waitForTimeout(300);
check('Cut', (await field.inputValue()) === 'one  three' && (await page.evaluate(() => window.board)) === 'two', await field.inputValue());
await rightClick(x, y);
await menu.getByText('Select all').click();
await page.waitForTimeout(200);
await rightClick(x, y);
await menu.getByText('Paste').click();
await page.waitForTimeout(300);
check('Select all, then Paste', (await field.inputValue()) === 'two', await field.inputValue());
await field.press('Control+z');
check('and Ctrl Z takes it back', (await field.inputValue()) === 'one  three', await field.inputValue());
await field.fill('');

// ── everywhere else ──────────────────────────────────────────────────────────
await rightClick(700, 130);
check('nothing on an empty place', (await menu.count()) === 0);
check('the web view never shows its own menu', (await page.evaluate(() => window.shown)) === 0);
const read = await page.evaluate(() => window.realRead().then(() => 'yes', (e) => e.name));
check('the real clipboard can be read without a question', read === 'yes' || read === 'DataError', read);

// ── the line under the box ───────────────────────────────────────────────────
const chatId = await chat.getAttribute('data-chat');
if ((await call('get_messages', { sessionId: chatId })).length === 0) await call('create_message', { input: { session_id: chatId, role: 'user', content: 'Which plants like shade?' } });
await chat.click();
await page.waitForTimeout(1200);
check('a chat says that AI can make mistakes', await page.getByText('AI can make mistakes. Please double-check.').isVisible());
await shot('chat');
await page.emulateMedia({ colorScheme: 'dark' });
[x, y] = await middle(chat);
await rightClick(x, y);
await shot('chat-dark');
await close();
await page.emulateMedia({ colorScheme: null });
await browser.close();
process.exit(failed ? 1 : 0);
