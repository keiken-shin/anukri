import assert from 'node:assert/strict';
import { linesOf, shown, withLine } from '../../src/components/memory/lines.ts';

assert.deepEqual(linesOf(' a \n\nb\n'), ['a', 'b']);
assert.equal(withLine('a\nb', null, 'c\nd'), 'a\nb\nc\nd');
assert.equal(withLine('a\nb', null, 'a'), 'a\nb', 'the same note is kept once');
assert.equal(withLine('a\nb\nc', 'b', 'x'), 'a\nx\nc');
assert.equal(withLine('a\nb\nc', 'b', ''), 'a\nc');
assert.equal(withLine('a\nb', 'gone', 'x'), 'a\nb\nx', 'a line changed elsewhere meanwhile is not lost');
assert.equal(shown('- likes tea'), 'likes tea');
console.log('lines: ok');
