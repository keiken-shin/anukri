// Run: node scripts/checks/logo.check.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The logo in the app and the two files that the app icons come from are the same drawing.
const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const lines = (s: string) => [...s.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1]);
const files = [...lines(read('docs/design/logo/anukri-cat.svg')), ...lines(read('public/anukri-mark.svg'))];
assert.equal(files.length, 4);
assert.deepEqual(lines(read('src/components/brand/AnukriMark.tsx')), files);

// The drawn name, too.
const name = read('src/components/brand/AnukriName.tsx').match(/NAME_LINES = \[([^\]]+)\]/)![1];
assert.deepEqual([...name.matchAll(/'([^']+)'/g)].map((m) => m[1]), lines(read('docs/design/logo/anukri-name.svg')));
console.log('logo: ok');
