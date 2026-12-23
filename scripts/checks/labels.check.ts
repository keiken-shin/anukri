import assert from 'node:assert/strict';
import { namesThatFit } from '../../src/utils/labels.ts';

const box = (id: string, x: number, weight: number) => ({ id, x, y: 0, width: 100, height: 30, weight });
const three = [box('a', 0, 1), box('b', 120, 5), box('c', 240, 2)];
assert.deepEqual([...namesThatFit(three, 1)].sort(), ['a', 'b', 'c'], 'with room, all have their name');
assert.deepEqual([...namesThatFit(three, 1.5)], ['b'], 'grown, the heaviest keeps its name');
assert.equal(namesThatFit([], 3).size, 0);
console.log('labels: ok');
