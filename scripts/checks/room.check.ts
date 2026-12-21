// Run: node scripts/checks/room.check.ts
import assert from 'node:assert/strict';
import { room, TOKENS_PER_PAGE } from '../../src/components/chat/room.ts';

const sec = (kind: string, label: string, tokens: number, included = true, dropped_reason: string | null = null) => ({
  kind,
  label,
  tokens,
  included,
  dropped_reason,
});

// The real report from the drafts test chat: a 32K window, 24,576 tokens for the prompt.
const r = room({
  budget_tokens: 24576,
  used_tokens: 1052 + 499 + 503,
  free_tokens: 24576 - 2054,
  chars_per_token: 2.74,
  messages_dropped: 0,
  sections: [sec('tools', 'tool definitions', 1052), sec('drafts', 'drafts', 499), sec('conversation', 'conversation', 503)],
});
assert.equal(TOKENS_PER_PAGE, 500);
assert.equal(r.windowPages, 66, '32,768 tokens is about 66 pages');
assert.equal(r.pagesLeft, 45, 'what is free for the prompt, in pages');
assert.equal(r.percentInUse, 31, 'the prompt and the reserve for the answer, of the whole window');
assert.equal(r.nearlyFull, false);
assert.deepEqual(
  r.parts.map((p) => [p.id, p.name, p.pages]),
  [
    ['tools', 'Tools the model can use', 2],
    ['drafts', 'Drafts', 1],
    ['talk', 'This conversation', 1],
    ['reply', 'Kept free for the answer', 16],
  ],
);
assert.equal(r.parts.at(-1)!.detail, 'So a long answer is not cut off');
assert.deepEqual(r.leftOut, []);

// Grouping, left out, and a part too small to round up to a page.
const g = room({
  budget_tokens: 3000,
  used_tokens: 2700,
  free_tokens: 300,
  chars_per_token: 3,
  messages_dropped: 4,
  sections: [
    sec('persona', 'persona', 100),
    sec('project_instructions', 'project instructions', 600),
    sec('documents', 'document passages', 2000, true, '2 weaker passages left out to fit'),
    sec('files', 'project files', 9000, false, 'needs 9000 tokens, 200 free once the conversation is kept whole'),
  ],
});
assert.deepEqual(
  g.parts.map((p) => [p.id, p.detail, p.pagesText]),
  [
    ['rules', 'persona, project instructions', '1 page'],
    ['documents', 'document passages', '4 pages'],
    ['reply', 'So a long answer is not cut off', '2 pages'],
  ],
);
assert.equal(g.nearlyFull, true, '2,700 + 1,000 of 4,000 is over 85%');
assert.deepEqual(
  g.leftOut.map((l) => l.name),
  ['Some document passages', 'Project files', '4 older messages'],
);
assert.equal(room({ ...g, sections: [sec('memory', 'memory', 40)] }).parts[0].pagesText, 'under a page');
console.log('room: ok');
