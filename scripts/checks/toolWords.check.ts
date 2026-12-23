import assert from 'node:assert/strict';
import { toolDid, whatWasDone } from '../../src/utils/toolWords.ts';

assert.equal(toolDid('search_documents', { query: 'pump' }), 'Searched the documents for "pump"');
assert.equal(toolDid('read_file', '{"path":"a.txt"}'), 'Read a.txt');
assert.equal(toolDid('read_file'), 'Read a file');
assert.equal(toolDid('get_time'), 'Used get time');
assert.equal(whatWasDone([]), 'Thought it through');
assert.equal(whatWasDone(['search_documents', 'find_in_documents', 'write_draft']), 'Searched the documents, wrote a draft');
assert.equal(whatWasDone(['web_search', 'read_link', 'write_draft', 'set_tasks']), 'Searched the web, read a page, wrote a draft and more');
console.log('toolWords: ok');
