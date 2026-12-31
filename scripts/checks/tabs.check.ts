import assert from 'node:assert/strict';
import { draftCame, EMPTY, keyOf, moveTab, openTab, pickTab, shutTab, tabOn, type Place, type Want } from '../../src/stores/tabs.ts';

const file = (id: string, passing = false): Want => ({ kind: 'file', file: { id, name: `${id}.pdf`, objectId: id }, passing });
const draft = (id: string): Want => ({ kind: 'draft', draft: { id } });
const keys = (p: Place) => p.tabs.map((t) => keyOf(t));
const front = (p: Place) => keyOf(tabOn(p)!);

// A thing has one tab. An empty tab becomes the thing that is opened in it.
let p = openTab(EMPTY, { kind: 'new' });
assert.ok(p.pane);
p = openTab(p, { kind: 'notes' });
assert.deepEqual(keys(p), ['notes']);
p = openTab(openTab(p, draft('a')), { kind: 'notes' });
assert.deepEqual(keys(p), ['notes', 'draft a']);
assert.equal(front(p), 'notes');

// Source marks share one tab. A file the person opened keeps its own.
p = openTab(openTab(p, file('x', true)), file('y', true));
assert.deepEqual(keys(p), ['notes', 'draft a', 'file y']);
p = openTab(p, file('y'));
p = openTab(p, file('z', true));
assert.deepEqual(keys(p), ['notes', 'draft a', 'file y', 'file z'], 'y is no passing tab any more');
p = openTab(p, file('y', true));
assert.ok(!tabOn(p)!.passing, 'a mark in a file that is open does not make it a passing one');

// Closing: the right one comes, then the left one, then nothing is open.
p = shutTab(p, tabOn(p)!.id);
assert.equal(front(p), 'file z');
p = shutTab(p, tabOn(p)!.id);
assert.equal(front(p), 'draft a');
p = shutTab(p, p.tabs[0].id);
assert.equal(front(p), 'draft a', 'closing another tab leaves the front one');
p = shutTab(p, tabOn(p)!.id);
assert.deepEqual([p.tabs.length, p.on, p.pane], [0, null, false]);

// The order.
p = openTab(openTab(openTab(EMPTY, { kind: 'notes' }), { kind: 'graph' }), { kind: 'docs' });
const [n, g, d] = p.tabs.map((t) => t.id);
assert.deepEqual(keys(moveTab(p, n, d)), ['graph', 'docs', 'notes']);
assert.deepEqual(keys(moveTab(p, d, n)), ['docs', 'notes', 'graph']);
assert.equal(moveTab(p, g, g), p);

// A new draft waits with a dot, and the dot goes when it is looked at.
let w = draftCame(p, 'a');
assert.equal(front(w), 'docs');
assert.ok(w.tabs[3].dot && w.news.includes('a'));
w = pickTab(w, w.tabs[3].id);
assert.ok(!tabOn(w)!.dot && w.news.length === 0);
assert.equal(draftCame(w, 'a').news.length, 0, 'the one on the screen is no news');
assert.deepEqual(draftCame(EMPTY, 'a'), { ...EMPTY, news: ['a'] }, 'it opens nothing by itself');
// An older version is on the screen: the new one takes its place.
const old = draftCame(openTab(EMPTY, { kind: 'draft', draft: { id: 'a', n: 1 } }), 'a');
assert.ok(tabOn(old)!.kind === 'draft' && (tabOn(old) as { draft: { n?: number } }).draft.n === undefined);

// Outside of a chat there is one tab.
assert.deepEqual(keys(openTab(openTab(EMPTY, draft('a'), true), draft('b'), true)), ['draft b']);

console.log('tabs: ok');
