// Remove everything an end-to-end check created.
//
// Finds by the tag (every E2E- tag by default) rather than by remembered ids, so it also clears
// anything left behind by an earlier failed run. Prints the counts before and
// after so the user's own data can be seen to be untouched.

const { chromium } = await import(
  'file:///D:/Projects/Experimental/meow/verdant/node_modules/playwright/index.mjs'
);

// Pass one tag to clean only that, e.g. `node cleanup.mjs E2E-PHASE2`.
const TAG = process.argv[2] || 'E2E-';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
let page = null;
for (const c of browser.contexts()) {
  for (const p of c.pages()) {
    if (p.url().match(/\/\/(localhost:\d+|tauri\.localhost)\//)) { page = p; break; }
  }
  if (page) break;
}
if (!page) { console.error('app page not found'); process.exit(2); }

const call = (cmd, args = {}) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

const allSessionsBefore = await call('get_sessions');
const allProjectsBefore = await call('get_projects');
console.log(`before: ${allProjectsBefore.length} projects, ${allSessionsBefore.length} sessions`);

const mySessions = allSessionsBefore.filter((s) => (s.title || '').includes(TAG));
const myProjects = allProjectsBefore.filter((p) => (p.name || '').includes(TAG));

for (const s of mySessions) {
  await call('delete_session', { id: s.id });
}
for (const p of myProjects) {
  await call('delete_project', { id: p.id });
}

const allSessionsAfter = await call('get_sessions');
const allProjectsAfter = await call('get_projects');
console.log(`removed ${mySessions.length} test sessions and ${myProjects.length} test projects`);
console.log(`after: ${allProjectsAfter.length} projects, ${allSessionsAfter.length} sessions`);

const leftovers = [
  ...allSessionsAfter.filter((s) => (s.title || '').includes(TAG)).map((s) => `session ${s.id}`),
  ...allProjectsAfter.filter((p) => (p.name || '').includes(TAG)).map((p) => `project ${p.id}`),
];
if (leftovers.length) {
  console.log('STILL PRESENT:', leftovers.join(', '));
  process.exit(1);
}
console.log('no test data left behind');
process.exit(0);
