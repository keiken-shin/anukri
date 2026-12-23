// Run every small check in this folder. Run: npm run check
import { readdirSync } from 'node:fs';
for (const f of readdirSync(new URL('.', import.meta.url)).filter((f) => f.endsWith('.check.ts'))) await import(`./${f}`);
