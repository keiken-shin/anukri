// Run: node scripts/checks/insertWords.check.ts
import assert from 'node:assert/strict';
import { insertWords } from '../../src/utils/insertWords.ts';

assert.deepEqual(insertWords('', 0, 'Hello.'), { value: 'Hello.', end: 6 });
assert.deepEqual(insertWords('Dear Tom,', 9, 'thank you.'), { value: 'Dear Tom, thank you.', end: 20 });
assert.deepEqual(insertWords('Dear Tom,\n', 10, 'Thank you.'), { value: 'Dear Tom,\nThank you.', end: 20 });
assert.deepEqual(insertWords('one three', 4, 'two'), { value: 'one two three', end: 7 });
assert.deepEqual(insertWords('one, three', 3, 'and two'), { value: 'one and two, three', end: 11 });
console.log('insertWords: ok');
