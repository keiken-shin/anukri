import assert from 'node:assert/strict';
import { csvRows, kindOfFile, pagesOf, saidLine, shapeOf, sheetOf } from '../../src/services/fileText.ts';

assert.deepEqual(pagesOf('plain'), [{ n: 0, text: 'plain' }]);
assert.deepEqual(pagesOf('[page 1]\nOne\n\ntwo\n\n[page 3]\nThree'), [{ n: 1, text: 'One\n\ntwo' }, { n: 3, text: 'Three' }]);
assert.deepEqual(sheetOf('## Sheet: Parts\nNo | Price\nHK-1 | 4'), { name: 'Parts', rows: [['No', 'Price'], ['HK-1', '4']] });
assert.deepEqual(csvRows('a,b\r\n"1,5","say ""hi"""\n\n'), [['a', 'b'], ['1,5', 'say "hi"']]);
assert.deepEqual(csvRows('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']], 'a comma can be a decimal sign');
assert.deepEqual(saidLine('[1:07] The valve'), { at: 67, text: 'The valve' });
assert.deepEqual(saidLine('[1:02:07] Thanks.'), { at: 3727, text: 'Thanks.' });
assert.equal(saidLine('no time'), null);
assert.equal(shapeOf('a.PDF'), 'pages');
assert.equal(shapeOf('Dockerfile'), 'code');
assert.equal(kindOfFile('a.mov'), 'Video');
assert.equal(kindOfFile('a.m4a'), 'Recording');
assert.equal(kindOfFile('a.py'), 'PY file');
