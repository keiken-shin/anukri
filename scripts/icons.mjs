// Draw docs/design/icons/icon-guide.svg from the icons in the code, so it is
// never a copy that went old. Run: npm run icons
import { readFileSync, writeFileSync } from 'node:fs';
import { createElement as h, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const INK = '#1f2328';
const QUIET = '#6b7280';
const GUIDE = '#e4572e';
const W = 480;

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
const icons = await vite.ssrLoadModule('/src/components/icons/index.tsx');
const base = await vite.ssrLoadModule('/src/components/icons/base.tsx');
await vite.close();

const attr = (o) => Object.entries(o).map(([k, v]) => `${k}="${v}"`).join(' ');
// Vector apps do not all know `currentColor`, so the file gets a real colour.
const LINE = attr({ fill: 'none', stroke: INK, 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
const text = (x, y, s, o = {}) => `<text ${attr({ x, y, 'font-family': 'Atkinson Hyperlegible Next, Arial, sans-serif', 'font-size': 6, fill: INK, ...o })}>${s}</text>`;
const inner = (Icon) => renderToStaticMarkup(h(Icon)).replace(/^<svg[^>]*>|<\/svg>$/g, '').replaceAll('currentColor', INK);
const group = (id, x, y, body, scale = 1) => `<g id="${id}" transform="translate(${x} ${y})${scale === 1 ? '' : ` scale(${scale})`}" ${LINE}>${body}</g>`;
const heading = (y, s) => text(24, y, s, { 'font-size': 9, 'font-weight': 700 });

/** The box, the safe area and the shapes that keep all icons the same size. */
const keylines = `<g fill="none" stroke="${GUIDE}" stroke-width="0.12"><rect width="24" height="24"/><rect x="4" y="4" width="16" height="16" stroke-dasharray="0.5 0.5"/><circle cx="12" cy="12" r="7.9"/><rect x="5" y="3.8" width="14" height="16.4" rx="4.4"/><rect x="3.4" y="4.4" width="17.2" height="15.2" rx="4.6"/><path d="M12 0v24M0 12h24"/></g>`;

const out = [];
let y = 34;
out.push(text(24, y, 'Anukri icons', { 'font-size': 16, 'font-weight': 700 }));
out.push(text(24, (y += 12), 'Minimal, a little round, calm. An icon hints at a thing. It does not have to draw it exactly.', { fill: QUIET, 'font-size': 7 }));

// How one is made.
out.push(heading((y += 26), 'How an icon is made'));
y += 10;
const steps = [
  ['Box and keylines', keylines, '24 x 24. Stay inside 4 to 20.'],
  ['Line', '<circle cx="11" cy="11" r="6.3"/><path d="M16 16l3.2 3.2"/>', '1.6 wide. Round ends and joins.'],
  ['Soft shape', `<circle cx="11" cy="11" r="2.8" fill="${INK}" stroke="none" opacity="0.32"/>`, 'At most one. No line, 32% opacity.'],
  ['Together', inner(icons.Search) + keylines, 'One colour, two to four shapes.'],
];
steps.forEach(([name, body, note], i) => {
  const x = 24 + i * 110;
  out.push(group(`how-${i + 1}`, x, y, body, 3.6), text(x, y + 98, name, { 'font-weight': 700 }), text(x, y + 106, note, { fill: QUIET, 'font-size': 5.4 }));
});
y += 134;

// Yes and no.
out.push(heading(y, 'Yes and no'));
y += 10;
const pairs = [
  ['Round corners', inner(icons.Folder), '<path stroke-linejoin="miter" stroke-linecap="butt" d="M4 18.5v-13h6l2 2.5h8v10.5z"/>', 'Sharp corners'],
  ['One line width', inner(icons.Clock), '<circle cx="12" cy="12" r="7.9" stroke-width="2.6"/><path stroke-width="0.8" d="M12 7.9V12l2.7 1.8"/>', 'Mixed widths'],
  ['Few shapes', inner(icons.FileText), '<rect x="5" y="3.8" width="14" height="16.4" rx="4.4"/><path d="M8 7h8M8 9.3h8M8 11.6h8M8 13.9h8M8 16.2h5"/>', 'Too much detail'],
];
pairs.forEach(([yes, good, bad, no], i) => {
  const x = 24 + i * 148;
  out.push(group(`yes-${i + 1}`, x, y, good, 2), group(`no-${i + 1}`, x + 66, y, bad, 2));
  out.push(text(x, y + 60, `Yes: ${yes}`, { fill: '#2f7d4f' }), text(x + 66, y + 60, `No: ${no}`, { fill: '#b3372c' }));
});
y += 88;

const grid = (list) => {
  const cols = 9;
  list.forEach(([name, body], i) => {
    const x = 24 + (i % cols) * 49;
    const top = y + Math.floor(i / cols) * 46;
    out.push(group(name, x + 8, top, body), text(x + 20, top + 33, name, { 'font-size': 4.6, 'text-anchor': 'middle', fill: QUIET }));
  });
  y += Math.ceil(list.length / cols) * 46 + 14;
};

out.push(heading(y, 'Shapes that a family shares'));
y += 10;
grid(Object.entries(base).filter(([, v]) => isValidElement(v)).map(([k, v]) => [k, renderToStaticMarkup(v)]));

for (const part of readFileSync(new URL('../src/components/icons/index.tsx', import.meta.url), 'utf8').split(/^\/\/ (?=[a-z])/m).slice(1)) {
  const title = part.split(/\r?\n/, 1)[0];
  out.push(heading(y, title[0].toUpperCase() + title.slice(1)));
  y += 10;
  grid([...part.matchAll(/export \{ (\w+) \}/g)].map(([, name]) => [name, inner(icons[name])]));
}

// One to one: an icon copied into a vector app is 24 x 24 there.
writeFileSync(
  new URL('../docs/design/icons/icon-guide.svg', import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}">
<!-- Made by "npm run icons" from src/components/icons. Do not change it by hand. -->
<rect id="background" width="${W}" height="${y}" fill="#ffffff"/>
${out.join('\n')}
</svg>
`,
);
console.log('docs/design/icons/icon-guide.svg');
