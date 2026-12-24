import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { inPicture, mistake, toDraw, toKeep } from './diagramText';

/**
 * Mermaid text into a picture (T9.83).
 *
 * The result is only ever shown as an `<img>`: there it cannot run a script,
 * load anything, or touch the page, whatever the model wrote. So it carries
 * its own font, and it stays one picture when it is saved.
 */

const FONT = '"Atkinson Hyperlegible Next", "Segoe UI", "Nirmala UI", sans-serif';
export const PAPER = '#fbf9f4';
const INK = '#1f2233';
const LINE = '#6d6f8a';

/** The branches of a mind map and the parts of a timeline, in soft paint. */
const PAINTS = ['#dcdcf2', '#f5e3c0', '#d5e8da', '#f3d5cc', '#d3e5ec', '#e9d8ea', '#e8e6c4', '#dfe0e6'];
const scale = Object.fromEntries(
  Array.from({ length: 12 }, (_, i) => [
    [`cScale${i}`, PAINTS[i % PAINTS.length]],
    [`cScaleLabel${i}`, INK],
    [`cScalePeer${i}`, LINE],
    [`cScaleInv${i}`, LINE],
  ]).flat(),
);

/** Ink on paper, with a few soft fills. Mermaid cannot read `oklch`. */
const LOOK = {
  darkMode: false,
  background: PAPER,
  fontFamily: FONT,
  fontSize: '15px',
  textColor: INK,
  lineColor: LINE,
  primaryColor: '#ebebf7',
  primaryBorderColor: '#4a4d93',
  primaryTextColor: INK,
  secondaryColor: '#f7ecd6',
  secondaryBorderColor: '#c39a4a',
  secondaryTextColor: INK,
  tertiaryColor: '#f3f0e8',
  tertiaryBorderColor: '#b9b4a4',
  tertiaryTextColor: INK,
  noteBkgColor: '#f7ecd6',
  noteBorderColor: '#c39a4a',
  noteTextColor: INK,
  edgeLabelBackground: PAPER,
  clusterBkg: '#f3f0e8',
  clusterBorder: '#cfcabb',
  // Flat, like the rest of Anukri.
  useGradient: false,
  nodeShadow: false,
  dropShadow: 'none',
  ...scale,
  // The middle of a mind map.
  git0: '#4a4d93',
  gitBranchLabel0: '#ffffff',
};

/** Only when the first diagram comes: Mermaid is large. */
const mermaid = () =>
  import('mermaid').then(({ default: m }) => {
    m.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      // Real text in the picture. HTML in it would not show in Word, and
      // could not be turned into a PNG.
      htmlLabels: false,
      theme: 'base',
      themeVariables: LOOK,
      // What a diagram may not change about itself.
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'fontFamily', 'theme', 'themeVariables', 'themeCSS'],
    });
    return m;
  });
let ready: ReturnType<typeof mermaid> | undefined;

const font = async () => {
  const [normal, bold] = await Promise.all([
    import('@fontsource/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-400-normal.woff2?inline'),
    import('@fontsource/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-600-normal.woff2?inline'),
  ]);
  const face = (weight: number, src: string) => `@font-face{font-family:"Atkinson Hyperlegible Next";font-weight:${weight};src:url(${src})}`;
  return face(400, normal.default) + face(600, bold.default);
};

export interface Drawing {
  svg: string;
  width: number;
  height: number;
}

/** "Parse error on line 2:" and a picture of the place. The list of its inner
 *  names for what could stand there helps nobody. */
const plain = (e: unknown) => inPicture(e instanceof Error ? e.message : String(e)).replace(/\nExpecting[^]*$/, '').trim().slice(0, 600);

let count = 0;
async function draw(source: string): Promise<Drawing> {
  ready ??= mermaid();
  const m = await ready;
  // Measured with the font it is shown in.
  await document.fonts.load(`15px ${FONT}`);
  // Mermaid measures the text on the page, so it gets a place nobody sees.
  const place = document.createElement('div');
  place.style.cssText = 'position:fixed;left:-99999px;top:0;width:1200px;visibility:hidden';
  document.body.append(place);
  try {
    const { svg } = await m.render(`diagram-${++count}`, source, place);
    const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    const [x, y, w, h] = (root.getAttribute('viewBox') ?? '0 0 800 600').split(/[\s,]+/).map(Number);
    // Air around it, and its real size: an <img> needs both numbers.
    const air = 16;
    const width = Math.ceil(w + 2 * air);
    const height = Math.ceil(h + 2 * air);
    root.setAttribute('viewBox', `${x - air} ${y - air} ${width} ${height}`);
    root.setAttribute('width', String(width));
    root.setAttribute('height', String(height));
    root.removeAttribute('style');
    // Round corners as attributes: Word does not read them from a style.
    for (const box of root.querySelectorAll('.node rect, rect.actor, .cluster rect')) {
      box.setAttribute('rx', '8');
      box.setAttribute('ry', '8');
    }
    for (const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); words.nextNode(); ) {
      const t = words.currentNode;
      if (t.parentElement?.localName !== 'style') t.nodeValue = inPicture(t.nodeValue ?? '');
    }
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    // Mermaid lets the line shine through the words on it.
    style.textContent = `${await font()}.edgeLabel rect,.labelBkg{opacity:1!important}`;
    root.prepend(style);
    return { svg: new XMLSerializer().serializeToString(root), width, height };
  } finally {
    place.remove();
  }
}

/** The last ones, so a list and a panel do not draw the same thing again. */
const drawn = new Map<string, Promise<Drawing>>();

/** Draws it, or rejects with Mermaid's own words about the mistake. */
export function drawDiagram(source: string): Promise<Drawing> {
  const key = source.trim();
  let d = drawn.get(key);
  if (!d) {
    const text = toDraw(key);
    const nonsense = mistake(key);
    d = (nonsense ? Promise.reject<Drawing>(new Error(nonsense)) : draw(text))
      // Its labels may be written in a way we do not know. The first mistake
      // is the one to tell: there the quotes are not in the way.
      .catch((e) => (nonsense || text === key ? Promise.reject(e) : draw(key).catch(() => Promise.reject(e))))
      .catch((e) => Promise.reject(new Error(plain(e))));
    drawn.set(key, d);
    if (drawn.size > 60) drawn.delete(drawn.keys().next().value!);
  }
  return d;
}

export const asUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** The same as a PNG, sharp enough for a slide. */
export async function asPng({ svg, width, height }: Drawing): Promise<Blob> {
  const img = new Image();
  img.src = asUrl(svg);
  await img.decode();
  // Twice or three times the size, but not past what a canvas can hold.
  const by = Math.min(3, 8000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * by);
  canvas.height = Math.round(height * by);
  const g = canvas.getContext('2d')!;
  g.fillStyle = PAPER;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((yes, no) => canvas.toBlob((b) => (b ? yes(b) : no(new Error('The picture could not be made.'))), 'image/png'));
}

/** The text for a file: as it is, or with its quotes when Mermaid needs them. */
export async function asMermaid(source: string): Promise<string> {
  const m = await (ready ??= mermaid());
  return (await m.parse(source, { suppressErrors: true })) ? source : toKeep(source);
}

/** Rust asks if a diagram can be drawn, before it keeps it (core/diagram.rs). */
export const answerDiagramChecks = () =>
  listen<{ id: string; source: string }>('diagram://check', async ({ payload }) => {
    const error = await drawDiagram(payload.source).then(
      () => null,
      (e: Error) => e.message,
    );
    await invoke('diagram_checked', { id: payload.id, error });
  });
