// Run: node scripts/checks/changes.check.ts
import assert from 'node:assert/strict';
import { changes } from '../../src/components/drafts/changes.ts';

const words = changes('a b c', 'a x c', 'words');
assert.deepEqual(words.filter((p) => p.removed).map((p) => p.text), ['b']);
assert.deepEqual(words.filter((p) => p.added).map((p) => p.text), ['x']);
assert.equal(words.map((p) => (p.removed ? '' : p.text)).join(''), 'a x c', 'the new text reads through');

const lines = changes('one\ntwo\nthree\n', 'one\nTWO\nthree\n', 'lines');
assert.deepEqual(lines.filter((p) => p.removed).map((p) => p.text), ['two\n']);
assert.deepEqual(lines.filter((p) => p.added).map((p) => p.text), ['TWO\n']);

assert.deepEqual(changes('same', 'same', 'words'), [{ added: false, removed: false, text: 'same' }]);
console.log('changes: ok');
