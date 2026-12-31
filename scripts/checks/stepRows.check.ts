import assert from 'node:assert/strict';
import { stepRows, toolLine, type Row, type StepEvent } from '../../src/utils/stepRows.ts';
import { whatWasDone } from '../../src/utils/toolWords.ts';

const read = (id: string, file: string, first: number, last: number, total = 112) => ({
  call: { id, function: { name: 'read_document', arguments: { file, from_page: first } } },
  result: { tool_call_id: id, content: JSON.stringify({ file, of: `${total} pages`, first, last, total, pages: [{ from: `${file}, p. ${first}` }] }) },
});
const step = (id: string, items: { call: any; result?: any }[]): StepEvent => ({ type: 'tool_call', id, calls: items.map((i) => i.call), results: items.flatMap((i) => (i.result ? [i.result] : [])) });
const thought = (id: string, live = false): StepEvent => ({ type: 'thought', id, content: id, live });
const tool = (id: string, name: string, args = {}) => ({ call: { id, function: { name, arguments: args } }, result: { tool_call_id: id, content: '{"ok":true}' } });
const wait = (id: string, name = 'read_document') => ({ call: { id, function: { name, arguments: { file: 'A' } } } });
const kinds = (rows: Row[]) => rows.map((r) => r.type);
const turning = (rows: Row[]) => rows.filter((r) => 'active' in r && r.active).length;

// Two documents, read by turns: two lines that count up.
const long = [thought('t1'), step('s1', [read('1', 'A', 1, 4), read('2', 'B', 1, 4, 128)]), thought('t2'), step('s2', [read('3', 'A', 5, 8)]), thought('t3', true)];
const now = stepRows(long, { working: true });
assert.deepEqual(kinds(now), ['thought', 'read', 'read', 'thought']);
const a = now[1];
assert.ok(a.type === 'read' && a.numbers.length === 8 && a.latest === 'pages 5 to 8' && a.total === 112 && a.active);
assert.deepEqual(a.inside.map((x) => x.id), ['1', 't2', '3'], 'the thought between two reads is inside');
assert.equal(turning(now), 1, 'one circle at most');
assert.equal(turning(stepRows(long, { working: true, writing: true })), 0, 'it writes the answer');
assert.equal(turning(stepRows(long, { working: false })), 0);

// The same page twice is one page.
const twice = stepRows([step('s', [read('1', 'A', 1, 4), read('2', 'A', 3, 6)])], { working: false })[0];
assert.ok(twice.type === 'read' && twice.numbers.length === 6);

// Calls that wait, and calls that never ran.
const batch = [step('s', [read('1', 'A', 1, 4), wait('2'), wait('3')])];
const busy = stepRows(batch, { working: true });
assert.deepEqual(busy.map((r) => ('active' in r && r.active ? 'now' : 'waiting' in r && r.waiting ? 'next' : r.type)), ['read', 'now', 'next']);
const over = stepRows(batch, { working: false });
assert.deepEqual(kinds(over), ['read', 'skipped']);
assert.ok(over[1].type === 'skipped' && over[1].text === '2 reads did not run');
assert.ok(turning(stepRows([...batch, step('n', [read('9', 'A', 9, 9)])], { working: true })) === 1, 'an older call that never ran does not turn');

// The same tool in a row, a failed read, and the notes.
const web = stepRows([step('1', [tool('a', 'web_search')]), thought('t'), step('2', [tool('b', 'web_search')]), step('3', [tool('c', 'read_link')])], { working: false, notes: ['x'] });
assert.deepEqual(kinds(web), ['tool', 'tool', 'noted']);
assert.ok(web[0].type === 'tool');
assert.equal(toolLine('web_search', web[0].inside.filter((x) => x.type === 'call')).did, 'Searched the web 2 times');
const failed = { ...wait('f'), result: { tool_call_id: 'f', content: '{"error":"No such file"}' } };
assert.deepEqual(kinds(stepRows([step('s', [failed])], { working: false })), ['tool']);

// An older chat: the pages stand only in the passages. A file in parts too.
const old = { call: { id: 'o', function: { name: 'read_document' } }, result: { tool_call_id: 'o', content: '{"file":"A","of":"20 pages","pages":[{"from":"A, p. 3"},{"from":"A, p. 5, 1.2 Title"}]}' } };
const o = stepRows([step('s', [old])], { working: false })[0];
assert.ok(o.type === 'read' && o.numbers.length === 3 && o.total === 20);

// A server without ids for its calls.
const none = stepRows([{ type: 'tool_call', id: 's', calls: [{ function: { name: 'web_search' } }, { function: { name: 'web_search' } }], results: [{ content: '{}' }] }], { working: false });
assert.deepEqual(kinds(none), ['tool', 'skipped']);

assert.equal(whatWasDone(['set_tasks', 'read_document'], 188), 'Updated the plan, read 188 pages');
console.log('stepRows: ok');
