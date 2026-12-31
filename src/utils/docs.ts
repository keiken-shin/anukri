/**
 * The documents of a chat, and what was found in them (T11.49).
 *
 * Three things know a document: the message it came with, the reading list
 * (`core/work.rs`), and the notes, which begin with the page they are from.
 */

export interface Doc {
  name: string;
  /** Missing for what Anukri read and does not keep, such as a web page. */
  objectId?: string;
  /** 'text' is the older kind, kept as plain text. */
  type?: 'text' | 'document';
  unit: 'page' | 'part' | 'file' | 'link';
  /** 0 until it is known. */
  total: number;
  /** The pages that Anukri opened one by one. */
  read: number[];
  /** Nothing of it is left to read. */
  whole: boolean;
  /** "12 pages", "3 minutes of speech". */
  about: string;
}

export interface Finding {
  id: string;
  /** The note as it is kept. */
  text: string;
  /** Its words, without the place before them and the source numbers after them. */
  said: string;
  place: string;
  marks: string;
  doc?: string;
  n?: number;
  byYou: boolean;
}

/** 1, 2, 3, 7 as [1, 3] and [7, 7]. */
export function spans(numbers: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of numbers) {
    const last = out[out.length - 1];
    if (last && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

/** A note that Anukri took from a page starts with it: "Manual.pdf, p. 4: ...". */
export function findingOf(note: { id: string; text: string; made_by: string }): Finding {
  const m = note.text.match(/^([^\n]{1,200}?), (?:p\.|part) (\d+): /);
  const place = m ? m[0] : '';
  // The page says the same as the number, and a person can read it.
  const marks = m ? (note.text.match(/(?:\s*\[\d{1,4}\])+\s*$/)?.[0] ?? '') : '';
  return { id: note.id, text: note.text, said: note.text.slice(place.length, note.text.length - marks.length), place, marks, doc: m?.[1], n: m ? Number(m[2]) : undefined, byYou: note.made_by === 'you' };
}

type Read = { name: string; unit: Doc['unit']; numbers: number[]; total: number };
type Known = Pick<Doc, 'name' | 'objectId' | 'type' | 'about'> & { pages: number; /** It went to the model whole, with its message. */ sent: boolean };

/** One list out of what was attached and what was read. */
export function docsOf(known: Known[], reads: Read[]): Doc[] {
  const of = (r: Read, k?: Known): Doc => ({
    name: r.name,
    objectId: k?.objectId,
    type: k?.type,
    unit: r.unit,
    total: r.total,
    read: r.numbers,
    whole: r.numbers.length >= r.total,
    about: k?.about ?? '',
  });
  const out = known.map((k): Doc => {
    const r = reads.find((x) => x.name === k.name);
    return r ? of(r, k) : { name: k.name, objectId: k.objectId, type: k.type, unit: 'page', total: k.pages, read: [], whole: k.sent, about: k.about };
  });
  return [...out, ...reads.filter((r) => !known.some((k) => k.name === r.name)).map((r) => of(r))];
}

/** What is read now comes first, then what is begun, then what waits. In each group, the ones with findings lead. */
export function ranked(docs: Doc[], findings: Finding[], now: string | null, working: boolean): Doc[] {
  const group = (d: Doc) => (!working ? 0 : d.name === now ? 0 : d.whole ? 3 : d.read.length ? 1 : 2);
  const found = (d: Doc) => findings.filter((f) => f.doc === d.name).length;
  return [...docs].sort((a, b) => group(a) - group(b) || found(b) - found(a));
}

/** "60 of 112", "all 112", "112 pages". */
export function progress(d: Doc): string {
  if (d.unit === 'file' || d.unit === 'link') return 'read';
  if (d.read.length === 0) return d.about;
  return d.whole ? `all ${d.total}` : `${d.read.length} of ${d.total}`;
}
