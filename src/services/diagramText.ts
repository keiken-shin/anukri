/**
 * Mermaid text that a model or a person wrote, made safe to draw (T9.83).
 *
 * Two things go wrong with it, and small models cannot mend either:
 *
 * - A label with a bracket in it and no quotes around it is refused, such as
 *   `A[Call Sam (on call)]`. The model then throws words away until it draws.
 * - Mermaid drops signs without a word. "Pressure > 5 bar" is drawn as
 *   "Pressure 5 bar", and in a sequence everything after a # is gone.
 *
 * So every label gets its quotes, and the signs that Mermaid reads as its own
 * are swapped for ones that look the same. `inPicture` puts the real ones back
 * once it is drawn.
 */

/** What Mermaid may take for its own, and what stands in for it meanwhile. */
const SIGNS: Record<string, string> = { '"': '\u02ba', '<': '\u02c2', '>': '\u02c3', '#': '\u266f', ';': '\u037e', '`': '\u02cb', '~': '\u02dc', ':': '\ua789' };
const REAL = Object.fromEntries(Object.entries(SIGNS).map(([sign, like]) => [like, sign]));

const hidden = (s: string) => s.replace(/["<>#;`~:]/g, (c) => SIGNS[c]);
/** The words of a finished picture, with the real signs. */
export const inPicture = (s: string) => s.replace(/[\u02ba\u02c2\u02c3\u266f\u037e\u02cb\u02dc\ua789]/g, (c) => REAL[c]);

/** Mermaid's own way to write a sign: `#quot;`, `#35;`. */
const NAMED: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>' };
const spelled = (s: string) => s.replace(/[#&](?:(quot|amp|lt|gt)|#?(\d{2,6}));/g, (_, name, n) => (name ? NAMED[name] : String.fromCodePoint(Math.min(Number(n), 0x10ffff))));

/** How the words of a label are written: for the drawing, or for a file. */
type Write = (words: string) => string;
const forDrawing: Write = (s) => spelled(s).split(/<br\s*\/?>/i).map(hidden).join('<br>');
const forFile: Write = (s) => s.replace(/"/g, '#quot;');

const quoted = (label: string, write: Write) => {
  const s = label.trim();
  // "`...`" is Mermaid's formatted text: it is left as it is.
  if (/^"`[^]*`"$/.test(s)) return s;
  // The outer quotes, also of "Call "Service"", but not of "this" or "that".
  return `"${write(/^"[^"]*"$|^"".*"$|^".*""$/.test(s) ? s.slice(1, -1) : s)}"`;
};

// ── flowchart ─────────────────────────────────────────────────────────────────

/** The shapes of a box: what opens it and what closes it, longest first. */
const SHAPES = [['([', '])'], ['((', '))'], ['[[', ']]'], ['[(', ')]'], ['{{', '}}'], ['[', ']'], ['{', '}'], ['(', ')']];
/** What can stand after a box: nothing, a link, another box, a class. */
const AFTER = String.raw`(?=\s*(?:$|;|&|:::|[-=]{2}|-\.|<-|[xo]--|~~~))`;
const escape = (s: string) => s.replace(/[[\](){}]/g, '\\$&');
const BOXES = SHAPES.map(([open, close]) => ({
  open,
  close,
  // The name of the box right before it, or this is a bracket inside a label.
  find: new RegExp(String.raw`(^|[\s&>|])([\w-]+)${escape(open)}(.+?)${escape(close)}${AFTER}`, 'g'),
}));

function flowLine(line: string, write: Write): string {
  if (/^\s*(%%|subgraph\b|end\b|style\b|classDef\b|class\b|linkStyle\b|click\b|direction\b|flowchart\b|graph\b)/.test(line)) return line;
  const kept: string[] = [];
  // A label that is done is set aside, so its own signs are not read again.
  const aside = (s: string) => `\u0001${kept.push(s) - 1}\u0001`;
  const label = (s: string) => aside(quoted(s, write));
  // Only right after a link: elsewhere it is a sign in a label.
  let out = line.replace(/(?<=(?:--|==|-\.)[-=.>xo]*\s*)\|([^|]+)\|/g, (_, s) => `|${label(s)}|`);
  // `A -- some words --> B` is the other way to write words on a link.
  out = out.replace(/(\s--|\s==|\s-\.)\s+((?!-+[->]|\|)\S[^|]*?)\s+(-->|---|--[xo]\b|==>|\.->)/g, (_, a, s, b) => `${a} ${label(s)} ${b}`);
  for (const { open, close, find } of BOXES) {
    out = out.replace(find, (_, before, name, s) => `${before}${name}${aside(open)}${label(s)}${aside(close)}`);
  }
  // Again and again: a label can hold one that was set aside before it.
  while (out.includes('\u0001')) out = out.replace(/\u0001(\d+)\u0001/g, (_, i) => kept[Number(i)]);
  return out;
}

// ── the others ────────────────────────────────────────────────────────────────

/** A box of a mind map: a name that may be left out, then a shape around the words. */
const MIND_BOX = /^([\w-]*)(\(\(|\{\{|\)\)|\[|\(|\))(.+?)(\)\)|\}\}|\(\(|\]|\)|\()$/;

/** `Floor only (never higher)` would be drawn as "never higher": Mermaid takes
 *  the first words for the name of the box, and drops them. */
function mindLine(line: string, write: Write, i: number): string {
  const text = line.trim();
  if (!text || text === 'mindmap' || /^(%%|::)/.test(text)) return line;
  const indent = line.slice(0, line.length - line.trimStart().length);
  const box = text.match(MIND_BOX);
  if (box) return `${indent}${box[1]}${box[2]}${quoted(box[3], write)}${box[4]}`;
  return /[[\](){}"<>#;`~:]/.test(text) ? `${indent}n${i}[${quoted(text, write)}]` : line;
}

/** A timeline shows quotes as they are, and models add them there too. */
const timeLine = (line: string, write: Write) =>
  /^\s*%%/.test(line) ? line : line.replace(/"/g, '').split(':').map((s) => (write === forFile ? s : write(s))).join(':');

/** The words stand after a colon, after `as`, or after a word such as `alt`. */
function talkLine(line: string, write: Write): string {
  // A note can stand over two at most, and is drawn from one to the other.
  line = line.replace(/^(\s*note over [^,:]+),[^:]*,([^,:]+:)/i, '$1,$2');
  const m = line.match(/^(\s*(?:(?:alt|else|opt|loop|par|and|critical|option|break|title)\s+|(?:participant|actor)\s+\S+\s+as\s+|state\s+"|[^:%"]+:(?!:)\s*))(.*)$/);
  if (!m || write === forFile) return line;
  // `state "words" as x`: the words end at the quote.
  const [, before, words] = m;
  if (/^\s*state\s+"$/.test(before)) return line.replace(/"([^"]*)"/, (_, s) => `"${write(s)}"`);
  return before + write(words);
}

const KINDS: [RegExp, (line: string, write: Write, i: number) => string][] = [
  [/^\s*(flowchart|graph)\b/m, flowLine],
  [/^\s*mindmap\b/m, mindLine],
  [/^\s*timeline\b/m, timeLine],
  [/^\s*(sequenceDiagram|stateDiagram)/m, talkLine],
];

/** Every line stays on its own line, so a mistake keeps its line number. */
function rewritten(source: string, write: Write): string {
  const line = KINDS.find(([kind]) => kind.test(source))?.[1];
  return line ? source.split('\n').map((l, i) => line(l, write, i)).join('\n') : source;
}

/** A text that Mermaid draws without an error, but as nonsense. */
export function mistake(source: string): string | null {
  const at = source.split('\n').findIndex((l) => /^\s*timeline\b(?!\s*(LR|TD|TB)?\s*$)/.test(l));
  const wrong = at >= 0 ? at : /^\s*timeline\b/m.test(source) ? source.split('\n').findIndex((l) => /--+>|^\s*[\w-]+\[.*\]\s*;?\s*$/.test(l)) : -1;
  return wrong < 0 ? null : `Mistake on line ${wrong + 1}: a timeline has the word timeline alone on its first line, and then one line for each event, without arrows or brackets, such as\n  January : Pump installed`;
}

/** The text to draw. */
export const toDraw = (source: string) => rewritten(source, forDrawing);
/** The text with its quotes in place, for another program. */
export const toKeep = (source: string) => rewritten(source, forFile);
