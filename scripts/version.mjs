// Set the number of the next version in every place, and make CHANGELOG.md from the commits.
// Run: node scripts/version.mjs 0.2.0
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('Say the version, for example: node scripts/version.mjs 0.2.0');
  process.exit(2);
}
process.chdir(`${import.meta.dirname}/..`);
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const change = (file, from, to) => {
  const text = readFileSync(file, 'utf8');
  if (!from.test(text)) throw new Error(`No version found in ${file}`);
  writeFileSync(file, text.replace(from, to));
};

run(`npm version ${version} --no-git-tag-version --allow-same-version`);
change('src-tauri/tauri.conf.json', /"version": "[^"]+"/, `"version": "${version}"`);
change('src-tauri/Cargo.toml', /^version = "[^"]+"/m, `version = "${version}"`);
change('src-tauri/Cargo.lock', /(name = "anukri"\r?\nversion = )"[^"]+"/, `$1"${version}"`);
run(`npx --yes git-cliff@2.14.2 --tag v${version} --output CHANGELOG.md`);
console.log(`\nThis is ${version} now. Look at the changes, commit them as "chore(release): ${version}", and bring them to main.`);
