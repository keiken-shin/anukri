// Run: node scripts/checks/fits.check.ts
import assert from 'node:assert/strict';
import { bestModel, fits } from '../../src/components/welcome/fits.ts';

const GB = 1e9;
const small = { id: 'small', bytes: 3 * GB };
const large = { id: 'large', bytes: 18 * GB };
assert.equal(fits(large, 24 * GB), true);
assert.equal(fits(large, 19 * GB), false, 'the chat needs room beside the model');
assert.equal(fits(large, 0), null);
assert.equal(bestModel([small, large], 24 * GB)?.id, 'large');
assert.equal(bestModel([small, large], 8 * GB)?.id, 'small');
assert.equal(bestModel([large, small], 2 * GB)?.id, 'small', 'none fits: the smallest');
assert.equal(bestModel([small, large], 0)?.id, 'small', 'not known: as Ollama lists them');
assert.equal(bestModel([], 24 * GB), undefined);
// llama.cpp does not say how large a model is before it is loaded.
assert.equal(bestModel([{ id: 'first' }, { id: 'last' }], 24e9)?.id, 'first');
console.log('fits: ok');
