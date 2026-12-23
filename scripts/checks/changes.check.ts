// Run: node scripts/checks/changes.check.ts
import assert from 'node:assert/strict';
import { blockChanges, changes } from '../../src/components/drafts/changes.ts';

const words = changes('a b c', 'a x c', 'words');
assert.deepEqual(words.filter((p) => p.removed).map((p) => p.text), ['b']);
assert.deepEqual(words.filter((p) => p.added).map((p) => p.text), ['x']);
assert.equal(words.map((p) => (p.removed ? '' : p.text)).join(''), 'a x c', 'the new text reads through');

const lines = changes('one\ntwo\nthree\n', 'one\nTWO\nthree\n', 'lines');
assert.deepEqual(lines.filter((p) => p.removed).map((p) => p.text), ['two\n']);
assert.deepEqual(lines.filter((p) => p.added).map((p) => p.text), ['TWO\n']);

assert.deepEqual(changes('same', 'same', 'words'), [{ added: false, removed: false, text: 'same' }]);
const doc = blockChanges(
  '# Title\n\nThe pump runs at 300 bar.\n\n- one\n- two\n\n```\na\n\nb\n```',
  '# Title\n\nThe pump runs at 350 bar.\n\n- one\n- three\n\n```\na\n\nb\n```\n\nNew end.',
);
assert.deepEqual(
  doc.map((b) => b.kind),
  ['same', 'edited', 'same', 'removed', 'added', 'same', 'added'],
  'a paragraph is compared by word, a list by item, a code block stays whole',
);
assert.deepEqual([doc[3].before, doc[4].after], ['- two', '- three']);
assert.equal(doc[1].after, 'The pump runs at 350 bar.');

console.log('changes: ok');
