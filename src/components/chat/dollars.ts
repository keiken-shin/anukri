/** Code, `$$...$$`, an escaped sign, and `$x^2$`: these stay as they are. */
const KEEP = /(`{3,}|~{3,})[\s\S]*?(?:\1|$)|(`+)[^`][\s\S]*?\2(?!`)|\$\$[\s\S]*?\$\$|\\[\s\S]|\$(?=[^\s$])[^$\n`]*[^\s$\\`]\$(?![\d$])/g;

/**
 * "$11,000 ... $800,000" is money, but between two dollar signs the maths
 * reader sees a formula. A formula has no space inside its signs, and no digit
 * behind them (the rule of Pandoc). Every other dollar sign is made plain.
 */
export function plainDollars(markdown: string): string {
  if (!markdown.includes('$')) return markdown;
  let out = '';
  let from = 0;
  const plain = (s: string) => s.replaceAll('$', '\\$');
  for (const m of markdown.matchAll(KEEP)) {
    out += plain(markdown.slice(from, m.index)) + m[0];
    from = m.index + m[0].length;
  }
  return out + plain(markdown.slice(from));
}
