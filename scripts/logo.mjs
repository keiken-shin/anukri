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
const name = readFileSync(join(root, 'docs/design/logo/anukri-name.svg'), 'utf8');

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

// The installer takes only .bmp. Twice the size it asks for, so it stays sharp on a scaled screen,
// and a little soft, because the installer shrinks it by leaving out dots.
async function bmp(file, width, height, html) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center}svg{display:block;filter:blur(.9px)}</style>${html}`);
  const png = (await page.screenshot()).toString('base64');
  const rgba = Buffer.from(await page.evaluate(async ([png, w, h]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d');
    c.drawImage(img, 0, 0);
    return [...c.getImageData(0, 0, w, h).data];
  }, [png, width, height]));
  const row = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * height);
  out.write('BM');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  // Rows go from the bottom up, and colors are blue, green, red
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4, to = 54 + (height - 1 - y) * row + x * 3;
      out[to] = rgba[from + 2];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from];
    }
  writeFileSync(join(icons, file), out);
}
const sized = (svg, width) => svg.replace('<svg ', `<svg width="${width}" `);
await bmp('installer-side.bmp', 328, 628, `<body style="background:#202065;color:#FAF8F3;flex-direction:column;gap:22px">${sized(cat, 250)}${sized(name, 150)}`);
await bmp('installer-top.bmp', 300, 114, `<body style="background:#fff;justify-content:flex-start;padding-left:24px;box-sizing:border-box">${sized(cat, 92)}`);
await browser.close();
console.log('logo: icons made');
