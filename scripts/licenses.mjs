// Writes THIRD-PARTY-LICENSES.txt: every library inside the installed app, with
// the license text that its own package carries. Run it after a library changes:
//
//   npm run licenses
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const LICENSE_FILE = /^(un)?licen[cs]e|^copying|^notice|^copyright/i;

function textsIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && LICENSE_FILE.test(f.name) && !/\.(js|rs|html|spdx)$/i.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), 'utf8').replace(/\r\n/g, '\n').trim())
    .filter(Boolean);
}

/** The screen: what npm installs for use, and not only for building. */
function npmPackages() {
  const all = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
  return Object.entries(all)
    .filter(([path, p]) => path && !p.dev && !p.devOptional && existsSync(path))
    .map(([path, p]) => ({
      name: path.split('node_modules/').pop(),
      version: p.version,
      // khroma names no license in its package file, only in its text.
      license: p.license ?? 'see its text',
      source: `https://www.npmjs.com/package/${path.split('node_modules/').pop()}`,
      texts: textsIn(path),
    }));
}

/** The Rust side, for Windows, without what only builds or tests it. */
function crates() {
  const meta = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'], {
      cwd: 'src-tauri',
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    }),
  );
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const inside = new Set();
  const visit = (id) => {
    if (inside.has(id)) return;
    inside.add(id);
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
  };
  visit(meta.resolve.root);
  inside.delete(meta.resolve.root);
  return [...inside].map((id) => {
    const p = packages.get(id);
    return { name: p.name, version: p.version, license: p.license ?? 'see its text', source: p.repository, texts: textsIn(dirname(p.manifest_path)) };
  });
}

const texts = new Map();
const line = (p) => {
  const numbers = p.texts.map((t) => {
    const key = createHash('sha256').update(t.replace(/\s+/g, ' ')).digest('hex');
    if (!texts.has(key)) texts.set(key, { n: texts.size + 1, text: t, of: [] });
    texts.get(key).of.push(p.name);
    return texts.get(key).n;
  });
  // Without a text of its own, the page of the project is where it stands.
  return `${p.name} ${p.version} - ${p.license}${numbers.length ? ` (text ${[...new Set(numbers)].join(', ')})` : p.source ? ` (${p.source})` : ''}`;
};
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const npm = npmPackages().sort(byName).map(line);
const rust = crates().sort(byName).map(line);

const rule = '-'.repeat(72);
writeFileSync(
  'THIRD-PARTY-LICENSES.txt',
  [
    'Anukri is licensed under the Apache License 2.0, see LICENSE.',
    'It is built with the work of others. Each library keeps its own license.',
    'This file is made by "npm run licenses". Do not edit it by hand.',
    '',
    `${rule}\nThe screen (${npm.length} packages)\n${rule}`,
    ...npm,
    '',
    `${rule}\nThe core (${rust.length} crates)\n${rule}`,
    ...rust,
    '',
    ...[...texts.values()].map((t) => `${rule}\nText ${t.n}\n${rule}\n\n${t.text}\n`),
  ].join('\n'),
);
const bare = [...npm, ...rust].filter((l) => !/\(text /.test(l));
console.log(`THIRD-PARTY-LICENSES.txt: ${npm.length} packages, ${rust.length} crates, ${texts.size} texts`);
if (bare.length) console.log(`Without a text in their package:\n  ${bare.join('\n  ')}`);
