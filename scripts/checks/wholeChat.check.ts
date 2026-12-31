import assert from 'node:assert/strict';
import { wholeChat } from '../../src/utils/wholeChat.ts';

const src = (n: number, file: string, page = 1) => ({ n, object_id: file, file, page, heading: null, text: `${file} ${page}` });
const one = wholeChat('Pumps', [
  { question: 'Which oil?\nAnd how much?', files: ['Manual.pdf'], answer: 'Type 5 [1].', sources: [src(1, 'a')] },
  { question: 'Where?', files: [], answer: 'At the top [2], see also [1] and a[9].', sources: [src(1, 'a'), src(2, 'b')] },
]);
assert.equal(one.markdown, '# Pumps\n\n**You**\n\n> Which oil?\n> And how much?\n>\n> Files: Manual.pdf\n\n**Anukri**\n\nType 5 [1].\n\n**You**\n\n> Where?\n\n**Anukri**\n\nAt the top [2], see also [1] and a[9].');
assert.deepEqual(one.sources.map((s) => [s.n, s.file]), [[1, 'a'], [2, 'b']]);

// Numbers that begin again: the same number may not mean two things.
const two = wholeChat('T', [
  { question: 'A', files: [], answer: 'x [1]', sources: [src(1, 'a')] },
  { question: 'B', files: [], answer: 'y [1] [2] [1]', sources: [src(1, 'b'), src(2, 'a')] },
]);
assert.ok(two.markdown.endsWith('y [3] [2] [3]'), two.markdown);
assert.deepEqual(two.sources.map((s) => [s.n, s.file]), [[1, 'a'], [2, 'a'], [3, 'b']]);

// A question that waits for its answer.
assert.equal(wholeChat('T', [{ question: 'A', files: [], answer: '', sources: null }]).markdown, '# T\n\n**You**\n\n> A');
console.log('wholeChat: ok');
