import assert from 'node:assert/strict';
import { docsOf, findingOf, progress, ranked, spans } from '../../src/utils/docs.ts';

assert.deepEqual(spans([1, 2, 3, 7, 9, 10]), [[1, 3], [7, 7], [9, 10]]);

const note = (text: string, made_by = 'model') => findingOf({ id: text, text, made_by });
assert.deepEqual([note('Manual, new.pdf, p. 12: Oil it [3]: daily').doc, note('Manual, new.pdf, p. 12: Oil it [3]: daily').n, note('Manual, new.pdf, p. 12: Oil it [3]: daily').said], ['Manual, new.pdf', 12, 'Oil it [3]: daily']);
assert.deepEqual([note('M.pdf, p. 1: Oil it. [3] [4]').said, note('M.pdf, p. 1: Oil it. [3] [4]').marks], ['Oil it.', ' [3] [4]']);
assert.equal(note('No page [3]').said, 'No page [3]');
assert.equal(note('Hoses.docx, part 2: Long').n, 2);
assert.equal(note('No page: only words').doc, undefined);
assert.equal(note('No page: only words').said, 'No page: only words');
assert.ok(note('x', 'you').byYou);

const known = (name: string, sent = false, pages = 10) => ({ name, objectId: name, type: 'document' as const, about: `${pages} pages`, pages, sent });
const docs = docsOf(
  [known('Short.pdf', true), known('Long.pdf', false, 112), known('Waits.pdf'), known('Done.pdf')],
  [
    { name: 'Long.pdf', unit: 'page', numbers: [1, 2, 3, 4], total: 112 },
    { name: 'Done.pdf', unit: 'page', numbers: [1, 2], total: 2 },
    { name: 'https://example.com', unit: 'link', numbers: [1], total: 1 },
  ],
);
assert.deepEqual(docs.map((d) => [d.name, d.whole, progress(d)]), [
  ['Short.pdf', true, '10 pages'],
  ['Long.pdf', false, '4 of 112'],
  ['Waits.pdf', false, '10 pages'],
  ['Done.pdf', true, 'all 2'],
  ['https://example.com', true, 'read'],
]);
const names = (list: { name: string }[]) => list.map((d) => d.name);
const found = [note('Done.pdf, p. 1: a'), note('Done.pdf, p. 2: b'), note('Long.pdf, p. 1: c')];
assert.deepEqual(names(ranked(docs, found, 'Waits.pdf', true)), ['Waits.pdf', 'Long.pdf', 'Done.pdf', 'Short.pdf', 'https://example.com']);
assert.deepEqual(names(ranked(docs, found, null, false)).slice(0, 3), ['Done.pdf', 'Long.pdf', 'Short.pdf']);

console.log('docs: ok');
