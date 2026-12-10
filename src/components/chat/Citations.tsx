import { useId } from 'react';

/** One numbered passage an answer was given (`Hit` in core/docs.rs). */
export interface Source {
  n: number;
  object_id: string;
  file: string;
  page: number;
  heading: string | null;
  text: string;
}

/** The sources saved with an answer, or null when it has none. */
export function parseSources(json?: string | null): Source[] | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** "manual.pdf, p. 12, 4.2 Main relief valve" (`place` in core/docs.rs). */
export function placeOf(s: Source): string {
  return [s.file, s.page > 0 ? `p. ${s.page}` : '', s.heading ?? ''].filter(Boolean).join(', ');
}

const CITE = /\[(\d{1,3})\]/g;

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

/**
 * remark plugin: each [n] in the answer's text becomes a link to `#source-n`,
 * which `CitationChip` draws. Only text is touched, so code keeps its
 * brackets.
 */
export function remarkCitations() {
  const visit = (node: MdNode) => {
    if (!node.children || node.type === 'link') return;
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== 'text' || !child.value || !/\[\d{1,3}\]/.test(child.value)) {
        visit(child);
        return [child];
      }
      const out: MdNode[] = [];
      let last = 0;
      for (const m of child.value.matchAll(CITE)) {
        if (m.index! > last) out.push({ type: 'text', value: child.value.slice(last, m.index) });
        out.push({ type: 'link', url: `#source-${m[1]}`, children: [{ type: 'text', value: m[1] }] });
        last = m.index! + m[0].length;
      }
      if (last < child.value.length) out.push({ type: 'text', value: child.value.slice(last) });
      return out;
    });
  };
  return (tree: MdNode) => visit(tree);
}

/**
 * One [n] in an answer. A known source opens its passage, so the reader can
 * check the claim against the document. A number the model was never given
 * is shown as a warning: that part of the answer has no source.
 */
export function CitationChip({ n, sources }: { n: number; sources: Source[] }) {
  const id = useId();
  const source = sources.find((s) => s.n === n);
  const chip =
    'inline-flex items-center justify-center min-w-[1.25rem] h-[1.125rem] px-1 mx-[1px] rounded-md ' +
    'text-[11px] leading-none font-medium tabular-nums align-[0.15em] no-underline transition-colors';

  if (!source) {
    return (
      <span
        className={`${chip} bg-amber-100 text-amber-800`}
        title={`The model wrote source ${n}, but it was never given a source ${n}. Do not trust this part without checking.`}
      >
        {n}?
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        className={`${chip} bg-zinc-100 text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900`}
        aria-label={`Source ${n}: ${placeOf(source)}`}
        title={placeOf(source)}
      >
        {n}
      </button>
      <span
        id={id}
        popover="auto"
        className="w-[26rem] max-w-[90vw] rounded-lg border border-zinc-200 bg-white p-0 text-left shadow-lg
          [position-area:block-end_span-inline-end] [position-try-fallbacks:flip-block,flip-inline]
          supports-[position-area:block-end]:[inset:auto]
          supports-[position-area:block-end]:m-0
          supports-[position-area:block-end]:mt-1"
      >
        <span className="flex items-baseline gap-2 border-b border-zinc-100 px-3 py-2">
          <span className="shrink-0 text-xs font-semibold text-zinc-900">Source {n}</span>
          <span className="truncate text-xs text-zinc-500">{placeOf(source)}</span>
        </span>
        <span className="block max-h-72 overflow-auto whitespace-pre-wrap px-3 py-2 text-xs leading-relaxed text-zinc-700 custom-scrollbar">
          {source.text}
        </span>
      </span>
    </>
  );
}

/**
 * The answer with a list of the sources it cites, for saving as a file: the
 * [n] marks mean nothing on paper without it.
 */
export function withSourceList(markdown: string, sources: Source[] | null): string {
  if (!sources?.length) return markdown;
  const cited = new Set([...markdown.matchAll(CITE)].map((m) => Number(m[1])));
  const list = sources.filter((s) => cited.has(s.n));
  if (!list.length) return markdown;
  return `${markdown.trimEnd()}\n\n## Sources\n\n${list.map((s) => `- [${s.n}] ${placeOf(s)}`).join('\n')}\n`;
}
