import assert from 'node:assert/strict';
import { plainDollars } from '../../src/components/chat/dollars.ts';

// From a real answer: the second sum made a formula of everything between them.
assert.equal(plainDollars('exceeding $11,000 [2]. The sum minus $800,000 divided by two [4].'), 'exceeding \\$11,000 [2]. The sum minus \\$800,000 divided by two [4].');
assert.equal(plainDollars('It costs $5-$10, or **$1,000,000** each, **$2** in all.'), 'It costs \\$5-\\$10, or **\\$1,000,000** each, **\\$2** in all.');
assert.equal(plainDollars('| $100 | $200 |'), '| \\$100 | \\$200 |');

// A formula stays a formula, and code stays code.
for (const same of ['The area is $x^2$, or $2\\pi r$.', '$$\na + b\n$$', 'Run `echo $A $B`.', '```sh\necho $A $B\n```', 'Already \\$5 and \\$6.', 'No sign.']) assert.equal(plainDollars(same), same);

// While the answer is still written, the code is not closed yet.
assert.equal(plainDollars('```sh\necho $A $B'), '```sh\necho $A $B');

console.log('dollars: ok');
