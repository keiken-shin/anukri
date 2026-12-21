// Run: node scripts/checks/writes.check.ts
import assert from 'node:assert/strict';
import { draftIdIn, draftWrites } from '../../src/components/drafts/writes.ts';

const call = (id: string, name: string, args: object) => ({ id, function: { name, arguments: JSON.stringify(args) } });
const res = (id: string, content: object) => ({ tool_call_id: id, content: JSON.stringify(content) });

const events = [
  { type: 'text' },
  {
    type: 'tool_call',
    calls: [
      call('a', 'write_draft', { kind: 'document', title: 'Plan', content: '# Plan', change: 'First version' }),
      call('b', 'edit_draft', { draft_id: 'd1', edits: [], change: 'Shorter intro' }),
      call('c', 'edit_draft', { draft_id: 'd1', edits: [] }),
      call('d', 'read_file', { path: 'x' }),
    ],
    results: [
      res('a', { draft_id: 'd1', version: 1, note: 'n' }),
      res('b', { draft_id: 'd1', version: 2, note: 'n' }),
      res('c', { error: 'edit 1: that text was not found' }),
      res('d', { content: 'hi' }),
    ],
  },
];
assert.deepEqual(draftWrites(events), [
  { draftId: 'd1', version: 1, change: 'First version' },
  { draftId: 'd1', version: 2, change: 'Shorter intro' },
]);

// A preview is cut at 600 characters, but the id is the first field.
assert.equal(draftIdIn('{"draft_id":"abc-123","version":3,"note":"The person sees'), 'abc-123');
assert.equal(draftIdIn('{"error":"nope"}'), null);
console.log('writes: ok');
