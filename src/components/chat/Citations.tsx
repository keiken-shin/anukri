import { cn } from '@/utils';
import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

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
  const source = sources.find((s) => s.n === n);
  const chip = 'mx-px h-[1.125rem] min-w-5 rounded-md px-1 align-[0.15em] text-[11px] leading-none tabular-nums';

  if (!source) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" className={cn(chip, 'border-warning/50 bg-warning/15 text-foreground')}>
            {n}?
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">
          The model wrote source {n}, but it was never given a source {n}. Check this part yourself.
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Badge asChild variant="secondary" className={cn(chip, 'cursor-pointer hover:bg-accent hover:text-foreground')}>
          <button type="button" aria-label={`Source ${n}: ${placeOf(source)}`} title={placeOf(source)}>
            {n}
          </button>
        </Badge>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[26rem] max-w-[90vw] gap-0 p-0">
        <div className="flex items-baseline gap-2 border-b px-3 py-2">
          <span className="shrink-0 text-xs font-semibold">Source {n}</span>
          <span className="truncate text-xs text-muted-foreground">{placeOf(source)}</span>
        </div>
        <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-72">
          <p className="px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap">{source.text}</p>
        </ScrollArea>
      </PopoverContent>
    </Popover>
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
