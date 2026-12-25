// Run: node scripts/checks/proof.check.ts
import assert from 'node:assert/strict';
import { claimIn, pageAt, provingPart, saidAt } from '../../src/components/chat/proof.ts';

const passage =
  '4.2 Main relief valve\n\nSet the main relief valve to 350 bar with the oil warm. Lock the nut\nafterwards to 85 Nm. Check the pressure again after ten minutes.\n- Replace the filter every 500 hours\n- Replace the oil every 2000 hours';
const part = (claim: string) => {
  const r = provingPart(passage, claim);
  return r && passage.slice(...r);
};

assert.equal(part('The lock nut takes 85 Nm.'), 'Lock the nut\nafterwards to 85 Nm.');
assert.equal(part('The relief valve is set to 350 bar'), 'Set the main relief valve to 350 bar with the oil warm.');
assert.equal(part('Change the oil after 2000 hours'), '- Replace the oil every 2000 hours');
assert.equal(part('The cabin has a radio'), null, 'nothing in common means no mark');

assert.equal(claimIn('First do this. The nut takes 85 Nm '), 'The nut takes 85 Nm');
assert.equal(claimIn('First do this. The nut takes 85 Nm. '), 'The nut takes 85 Nm.', 'a mark after the full stop');
assert.equal(claimIn('Set it to 3.5 bar'), 'Set it to 3.5 bar');
// A recording: the mark falls on one line, and that line says when.
const talk = '[1:01] First, the relief valve.\n[1:07] It opens at 330 bar.\n[1:02:09] Thank you.';
assert.equal(saidAt(talk, provingPart(talk, 'The valve opens at 330 bar')), 67);
assert.equal(saidAt(talk, null), 61);
assert.equal(saidAt(talk, [talk.indexOf('[1:02'), talk.length]), 3729);
assert.equal(saidAt('No times here.', null), null);
// A short claim still finds its moment, and a time is not a value (T9.101).
const exam = '[0:00] Good morning.\n[0:32] It is at 10 o\'clock.\n[0:40] You need a pencil and a ruler.\n[0:49] Phones stay in your bag.\n[1:00] The room is the large hall.';
const from = (claim: string) => saidAt(exam, provingPart(exam, claim));
assert.equal(from('A pencil '), 40, 'one word is the whole claim');
assert.equal(from('Your phone, it stays in your bag '), 49, 'phone and phones are one word');
assert.equal(from('It starts at 10:00 '), 32, 'the 00 of [1:00] is no proof');
assert.equal(provingPart(exam, 'A sandwich '), null);
const rent = '4. Pets and noise\nCats are allowed without asking. A dog needs a letter.';
assert.equal(rent.slice(...provingPart(rent, 'According to section 4 ')!), '4. Pets and noise\nCats are allowed without asking.');

const file = '[page 1]\nSafety first.\n\n[page 2]\nThe valve opens at 330 bar.';
assert.equal(pageAt(file, provingPart(file, 'The valve opens at 330 bar')), 2);
assert.equal(pageAt(file, null), 0);

console.log('proof: ok');
