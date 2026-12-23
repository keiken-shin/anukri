// Run: node scripts/checks/startPage.check.ts
import assert from 'node:assert/strict';
import { greet, nextGreeting } from '../../src/components/chat/startPage.ts';

for (let hour = 0; hour < 24; hour++) {
  const seen = new Set<string>();
  let before = '';
  for (let i = 0; i < 300; i++) {
    const line = nextGreeting(hour);
    assert.notEqual(line, before, 'the same greeting twice in a row');
    assert.equal(line.split('{}').length, 2, line);
    seen.add((before = line));
  }
  assert.equal(seen.size, 8, `hour ${hour}`);
  assert.equal([...seen].some((l) => l.startsWith('Good morning')), hour >= 5 && hour < 12, `hour ${hour}`);
}
assert.equal(greet('Good morning{}.', ' Mia '), 'Good morning, Mia.');
assert.equal(greet('Good morning{}.', '  '), 'Good morning.');
assert.equal(greet('Good morning{}.', '$& {}'), 'Good morning, $& {}.');
console.log('startPage: ok');
