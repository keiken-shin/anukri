// Every icon is exported, is in the guide, and leaves the look to `icon()` (docs/design/icons.md).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../../src/components/icons/', import.meta.url);
const index = readFileSync(new URL('index.tsx', dir), 'utf8');
const guide = readFileSync(new URL('../../docs/design/icons/icon-guide.svg', import.meta.url), 'utf8');
const OWN_LOOK = /#[0-9a-f]{3,8}\b|rgb|hsl|oklch|strokeWidth|strokeLine|className|style=|transform|<text|[Gg]radient|<filter/;
for (const f of readdirSync(dir)) {
  const name = f.replace(/\.tsx$/, '');
  if (name === 'index' || name === 'base') continue;
  assert.ok(index.includes(`export { ${name} } from './${name}';`), `${f} is not exported in icons/index.tsx`);
  assert.ok(guide.includes(`<g id="${name}"`), `${name} is not in icon-guide.svg: run npm run icons`);
  // The one icon that moves draws its own svg.
  if (name === 'PanelIcon') continue;
  const look = readFileSync(new URL(f, dir), 'utf8').match(OWN_LOOK);
  assert.ok(!look, `${f} sets its own look: ${look?.[0]}`);
}
console.log('icons: ok');
