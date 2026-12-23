// Run: node scripts/checks/settings.check.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { findSettings, SETTINGS } from '../../src/components/settings/settings.ts';

assert.equal(findSettings('dark')[0], 'theme');
assert.equal(findSettings('  Mic')[0], 'microphone');
assert.equal(findSettings('memory')[0], 'notes');
assert.equal(findSettings('default model')[0], 'installed');
assert.deepEqual(findSettings(''), []);
assert.deepEqual(findSettings('zzz'), []);
assert.ok(findSettings('voice').includes('language'), 'the name of a part finds what is in it');

// Each setting in the list is on screen somewhere, or the search leads nowhere.
const dir = new URL('../../src/components/settings/', import.meta.url);
const code = readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
for (const id of Object.keys(SETTINGS)) assert.match(code, new RegExp(`<Setting\\s+id="${id}"`), `${id} is not drawn`);
console.log('settings: ok');
