/** The words for what the source check found (`check_sources` in core/cite.rs). */

/** One thing in a text that is not in the sources named for it (`Doubt` in core/cite.rs). */
export interface Doubt {
  kind: 'source' | 'quotation' | 'number';
  what: string;
  sources: number[];
  /** The sources that do have it: often the model wrote the number of a neighbour. */
  instead: number[];
}

export interface Check {
  /** Values and quotations that are in the source named for them. */
  found: number;
  doubts: Doubt[];
  /** Values and quotations that name no source. */
  unnamed: number;
  /** Those of them that are in none of the passages the model was given. */
  nowhere: string[];
  /** Sentences that say something, and the ones of them that have no mark. */
  sentences: number;
  silent: string[];
}

/** More than this many are counted, not listed. */
export const SHOWN = 4;

/** "source 4", "sources 4 and 10" */
const named = (n: number[]) => (n.length === 1 ? `source ${n[0]}` : `sources ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);

/** Without the stars of bold text. */
const plainText = (words: string) => words.replace(/[*_]/g, '');

export function doubtLine(d: Doubt): string {
  if (d.kind === 'source') return `There is no source ${d.what}.`;
  const but = d.instead.length ? `, but it is in ${named(d.instead)}.` : '.';
  if (d.kind === 'number') return `The number ${d.what} is not in ${named(d.sources)}${but}`;
  return `\u201c${plainText(d.what)}\u201d is not in ${named(d.sources)} word for word${but}`;
}

/** "4 numbers and quotations are in the source they name. 3 name no source, and 930 is on none of the searched pages." */
export function lines({ found, unnamed, nowhere }: Pick<Check, 'found' | 'unnamed' | 'nowhere'>): string {
  const things = (n: number) => (n === 1 ? '1 number or quotation' : `${n} numbers and quotations`);
  const out: string[] = [];
  if (found) out.push(`${things(found)} ${found === 1 ? 'is in the source it names' : 'are in the source they name'}.`);
  if (unnamed) {
    const some = nowhere.slice(0, SHOWN).map(plainText);
    if (nowhere.length > SHOWN) some.push(`${nowhere.length - SHOWN} more`);
    const list = some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]} are` : `${some[0]} is`;
    const lost = nowhere.length ? `, and ${list} on none of the searched pages` : '';
    out.push(`${found ? unnamed : things(unnamed)} ${unnamed === 1 ? 'names' : 'name'} no source${lost}.`);
  }
  return out.join(' ');
}

/** "No page found for 2 of 9 sentences: ..." The start of each is enough to find it. */
export function silentLine({ sentences, silent }: Pick<Check, 'sentences' | 'silent'>): string {
  if (!silent.length) return sentences > 1 ? `Each of the ${sentences} sentences has a page to compare it with.` : '';
  const start = (s: string) => {
    const words = plainText(s).split(/\s+/);
    return `\u201c${words.slice(0, 6).join(' ')}${words.length > 6 ? ' ...' : ''}\u201d`;
  };
  const more = silent.length > SHOWN ? `, and ${silent.length - SHOWN} more` : '';
  return `No page found for ${silent.length} of ${sentences} ${sentences === 1 ? 'sentence' : 'sentences'}: ${silent.slice(0, SHOWN).map(start).join(', ')}${more}.`;
}
