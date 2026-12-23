// The message tree: versions of a question or an answer, and old flat chats.
import assert from 'node:assert/strict';
import { ROOT, threadOf } from '../../src/utils/thread.ts';

const m = (id: string, parent_id: string | null, sort_order: number) => ({ id, parent_id, sort_order }) as any;
const ids = (list: any[], chosen = {}) => threadOf(list, chosen).path.map((x) => x.id).join(' ');

const edited = [m('q1', null, 0), m('a1', 'q1', 1), m('q2', ROOT, 2), m('a2', 'q2', 3)];
assert.equal(ids(edited), 'q2 a2', 'an edited first question takes the place of the first');
assert.equal(ids(edited, { [ROOT]: 'q1' }), 'q1 a1', 'and the first wording can be chosen again');
assert.equal(threadOf(edited).versions[ROOT].length, 2);

const again = [m('q', null, 0), m('a1', 'q', 1), m('a2', 'q', 2)];
assert.equal(ids(again), 'q a2');
assert.equal(ids(again, { q: 'a1' }), 'q a1');
assert.equal(ids(again, { q: 'gone' }), 'q a2', 'a version that is gone is not chosen');

assert.equal(ids([m('x', null, 0), m('y', null, 1), m('z', null, 2)]), 'x y z', 'an old flat chat stays in order');
assert.equal(ids([]), '');
console.log('thread: ok');
