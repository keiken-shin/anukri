// Makes the app icons from the two logo drawings. Run: npm run logo
// Up to 32 px an icon shows the eyes, above that the whole cat.
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const icons = join(root, 'src-tauri/icons');
const eyes = readFileSync(join(root, 'public/anukri-mark.svg'), 'utf8');
const cat = readFileSync(join(root, 'docs/design/logo/anukri-cat.svg'), 'utf8');

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const page = await browser.newPage();
async function draw(size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${size <= 32 ? eyes : cat}`);
  return page.screenshot({ omitBackground: true });
}

// Tauri makes every size, for every system, from one large picture of the cat.
const dir = mkdtempSync(join(tmpdir(), 'anukri-logo-'));
writeFileSync(join(dir, 'cat.png'), await draw(1024));
execSync(`npx tauri icon "${join(dir, 'cat.png')}"`, { cwd: root, stdio: 'ignore' });
rmSync(dir, { recursive: true });

// Then the small ones get the eyes.
for (const f of readdirSync(icons).filter((f) => f.endsWith('.png'))) {
  const width = readFileSync(join(icons, f)).readUInt32BE(16);
  if (width <= 32) writeFileSync(join(icons, f), await draw(width));
}

// The .ico holds one picture for each size. 32 is first: Tauri shows that one for an open window.
const sizes = [32, 16, 20, 24, 40, 48, 64, 256];
const pictures = [];
for (const s of sizes) pictures.push(await draw(s));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(s % 256, e);
  head.writeUInt8(s % 256, e + 1);
  head.writeUInt16LE(1, e + 4);
  head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(pictures[i].length, e + 8);
  head.writeUInt32LE(at, e + 12);
  at += pictures[i].length;
});
writeFileSync(join(icons, 'icon.ico'), Buffer.concat([head, ...pictures]));
await browser.close();
console.log('logo: icons made');
