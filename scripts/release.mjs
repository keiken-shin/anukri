// The parts of a release that the job on GitHub needs (.github/workflows/release.yml).
//
//   node scripts/release.mjs check             before the build: is the number right and new, and does the key work?
//   node scripts/release.mjs files <out dir>   after it: check the signature, and write what goes on the release page
//
// NOTES holds a few plain sentences about what is new.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
const { version } = conf;
const stop = (why) => {
  console.error(`::error::${why}`);
  process.exit(1);
};

/** Is this the signature of the owner of `pubkey` on `bytes`? Both are minisign texts in base64, as Tauri writes them. */
export function signedBy(pubkey, signature, bytes) {
  const line = (text, n) => Buffer.from(Buffer.from(text, 'base64').toString('utf8').split('\n')[n], 'base64');
  const key = line(pubkey, 1);
  const sig = line(signature, 1);
  // Two letters for the kind ("ED": the hash is signed), 8 bytes for the number of the key, then the key or the signature.
  if (sig.subarray(0, 2).toString() !== 'ED' || !key.subarray(2, 10).equals(sig.subarray(2, 10))) return false;
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]);
  return verify(null, createHash('blake2b512').update(bytes).digest(), createPublicKey({ key: spki, format: 'der', type: 'spki' }), sig.subarray(10));
}

/** Sign something small now, and not find out after the whole build. */
function keyWorks() {
  const file = join(mkdtempSync(join(tmpdir(), 'anukri-')), 'try.txt');
  writeFileSync(file, 'try');
  try {
    execSync(`npx tauri signer sign "${file}"`, { cwd: root, stdio: 'ignore' });
  } catch {
    return false;
  }
  return signedBy(conf.plugins.updater.pubkey, readFileSync(`${file}.sig`, 'utf8'), readFileSync(file));
}

function check() {
  const others = {
    'package.json': JSON.parse(read('package.json')).version,
    'Cargo.toml': read('src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1],
    'CHANGELOG.md': read('CHANGELOG.md').match(/^## (\S+)/m)?.[1],
  };
  for (const [file, v] of Object.entries(others)) if (v !== version) stop(`${file} says ${v}, and tauri.conf.json says ${version}. Run scripts/version.mjs.`);
  if (execSync(`git ls-remote --tags origin refs/tags/v${version}`).length) stop(`${version} is released already. Take a new number with scripts/version.mjs.`);
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY) stop('The secret TAURI_SIGNING_PRIVATE_KEY is not there, so installed apps would refuse this version.');
  if (!process.env.NOTES?.trim()) stop('Say what is new.');
  if (!keyWorks()) stop('The key, or its password, does not fit the public key in tauri.conf.json. Set both secrets again (docs/releasing.md).');
  console.log(`Ready to build ${version}.`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
}

function files(out) {
  const file = `Anukri_${version}_x64-setup.exe`;
  const built = new URL(`src-tauri/target/release/bundle/nsis/${file}`, root);
  const bytes = readFileSync(built);
  const signature = readFileSync(new URL(`${built}.sig`), 'utf8').trim();
  if (!signedBy(conf.plugins.updater.pubkey, signature, bytes)) stop('The signature does not fit the public key in tauri.conf.json. Installed apps would refuse this version.');
  const notes = process.env.NOTES.trim();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const url = `https://github.com/keiken-shin/anukri/releases/download/v${version}/${file}`;

  mkdirSync(out, { recursive: true });
  copyFileSync(built, join(out, file));
  // What installed apps read once a day.
  writeFileSync(join(out, 'latest.json'), JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': { signature, url } } }, null, 2));
  writeFileSync(
    join(out, 'notes.md'),
    `${notes}

## Get it

Download \`${file}\` below, and open it. You need Windows 11. Windows 10 may work too, but we have not tried it.
**Do you have Anukri already?** Then it tells you about this version by itself.

Windows can show a blue warning, because the installer has no Windows certificate yet. Click "More info", and then "Run anyway".

Do you want to check the file first? Its SHA-256 is \`${sha256}\`.

[All changes](https://github.com/keiken-shin/anukri/blob/v${version}/CHANGELOG.md)
`,
  );
  console.log(`${file}: ${(bytes.length / 1e6).toFixed(1)} MB, ${sha256}, and the signature is right.`);
}

const [what, out] = process.argv.slice(2);
if (what === 'check') check();
else if (what === 'files' && out) files(out);
