// What the source check says under an answer (T11.13).
import assert from 'node:assert/strict';
import { doubtLine, lines, silentLine } from '../../src/components/chat/doubts.ts';

assert.equal(doubtLine({ kind: 'number', what: '20', sources: [6], instead: [] }), 'The number 20 is not in source 6.');
assert.equal(doubtLine({ kind: 'quotation', what: 'at least **20 minutes**', sources: [6, 7, 9], instead: [] }), '\u201cat least 20 minutes\u201d is not in sources 6, 7 and 9 word for word.');
assert.equal(doubtLine({ kind: 'source', what: '10', sources: [10], instead: [] }), 'There is no source 10.');
assert.equal(doubtLine({ kind: 'number', what: '11,000', sources: [3], instead: [2] }), 'The number 11,000 is not in source 3, but it is in source 2.');

const said = (found: number, unnamed: number, nowhere: string[] = []) => lines({ found, unnamed, nowhere });
assert.equal(said(4, 3, ['930']), '4 numbers and quotations are in the source they name. 3 name no source, and 930 is on none of the searched pages.');
assert.equal(said(1, 1), '1 number or quotation is in the source it names. 1 names no source.');
assert.equal(said(0, 9, ['1', '2', '3', '4', '5', '6']), '9 numbers and quotations name no source, and 1, 2, 3, 4 and 2 more are on none of the searched pages.');
assert.equal(said(0, 0), '');

assert.equal(silentLine({ sentences: 9, silent: ['The **kitchen** is new and very bright in summer.', 'Dear Mia, hello.'] }), 'No page found for 2 of 9 sentences: \u201cThe kitchen is new and very ...\u201d, \u201cDear Mia, hello.\u201d.');
assert.equal(silentLine({ sentences: 3, silent: [] }), 'Each of the 3 sentences has a page to compare it with.');
assert.equal(silentLine({ sentences: 0, silent: [] }), '');

console.log('doubts: ok');
