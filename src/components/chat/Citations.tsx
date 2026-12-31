import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/utils';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { frontProof, useUiStore } from '@/stores/uiStore';
import { isRecording } from '@/services/documents';
import { clock } from '@/services/fileText';
import { claimIn } from './proof';
import { doubtLine, type Doubt } from './doubts';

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
  return [s.file, s.page > 0 ? (isRecording(s.file) ? `from ${clock((s.page - 1) * 60)}` : `p. ${s.page}`) : '', s.heading ?? ''].filter(Boolean).join(', ');
}

const CITE = /\[(\d{1,3})\]/g;

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[]; data?: { hName: string; hProperties: { className: string } } };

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
        const mark: MdNode = { type: 'link', url: `#source-${m[1]}`, children: [{ type: 'text', value: m[1] }] };
        last = m.index! + m[0].length;
        // The full stop behind a mark stays on its line.
        const stop = child.value.slice(last).match(/^[.,;:!?)]+/)?.[0];
        if (stop) {
          last += stop.length;
          out.push({ type: 'emphasis', data: { hName: 'span', hProperties: { className: 'whitespace-nowrap' } }, children: [mark, { type: 'text', value: stop }] });
        } else out.push(mark);
      }
      if (last < child.value.length) out.push({ type: 'text', value: child.value.slice(last) });
      return out;
    });
  };
  return (tree: MdNode) => visit(tree);
}

const chipsOf = (messageId: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-cite^="${CSS.escape(messageId)}-"]`)];

/** The mark on the page for source `n` of an answer. */
export function chipFor(messageId: string, n: number): HTMLElement | null {
  return document.querySelector(`[data-cite="${CSS.escape(`${messageId}-${n}`)}"]`);
}

/** The words a mark stands behind: its sentence, or its whole table row. */
export function claimAt(chip: HTMLElement): string {
  const row = chip.closest('tr');
  const block = row ?? chip.closest('p, li, blockquote, h1, h2, h3') ?? chip.parentElement!;
  const range = document.createRange();
  range.selectNodeContents(block);
  if (!row) range.setEndBefore(chip);
  const part = range.cloneContents();
  // The marks themselves are numbers, and would be read as values.
  part.querySelectorAll('[data-cite]').forEach((el) => el.remove());
  if (row) return [...part.querySelectorAll('td, th')].map((c) => c.textContent).join(' ');
  return claimIn(part.textContent ?? '');
}

/** All text a mark stands behind: back to the mark before it in its paragraph, or its whole table row. */
function behind(chip: HTMLElement): string {
  const block = chip.closest('tr') ?? chip.closest('p, li, blockquote, h1, h2, h3') ?? chip.parentElement!;
  if (block.tagName === 'TR') return block.textContent ?? '';
  const range = document.createRange();
  range.selectNodeContents(block);
  range.setEndBefore(chip);
  const marks = [...block.querySelectorAll('[data-cite]')];
  for (const mark of marks.slice(0, marks.indexOf(chip)).reverse()) {
    const since = range.cloneRange();
    since.setStartAfter(mark);
    // Marks side by side stand behind the same words.
    if (/[\p{L}\p{N}]/u.test(textOf(since))) return textOf(since);
  }
  return textOf(range);
}

/** The words of a range without its marks. */
function textOf(range: Range): string {
  const part = range.cloneContents();
  part.querySelectorAll('[data-cite]').forEach((el) => el.remove());
  return part.textContent ?? '';
}

/** The sources an answer really cites, in the order they are read. */
function citedIn(messageId: string, sources: Source[]): Source[] {
  const order = [...new Set(chipsOf(messageId).map((el) => Number(el.dataset.cite!.slice(messageId.length + 1))))];
  return order.flatMap((n) => sources.find((s) => s.n === n) ?? []);
}

/**
 * One [n] in an answer. A known source opens its passage in the sheet beside
 * the page (T7.4), so the claim stays in view while the reader checks it; the
 * chip of the open one is marked in highlighter. A number the model was never
 * given is shown as a warning: that part of the answer has no source.
 */
export function CitationChip({ n, sources, messageId, doubts, inDraft }: { n: number; sources: Source[]; messageId: string; doubts?: Doubt[]; inDraft?: boolean }) {
  const source = sources.find((s) => s.n === n);
  const openProof = useUiStore((s) => s.openProof);
  const open = useUiStore((s) => {
    const p = frontProof(s);
    return p?.messageId === messageId && p.n === n;
  });
  // The check names what it did not find. The mark behind those words says so too.
  const button = useRef<HTMLButtonElement>(null);
  const [doubted, setDoubted] = useState('');
  useLayoutEffect(() => {
    const mine = doubts?.filter((d) => d.sources.includes(n)) ?? [];
    const text = mine.length && button.current ? behind(button.current) : '';
    setDoubted(mine.filter((d) => text.includes(d.what.replace(/[*_]/g, ''))).map(doubtLine).join(' '));
  }, [doubts, n]);
  // The passage opens under a draft and takes its lower half: the claim stays in view.
  useEffect(() => {
    if (open && inDraft && document.activeElement === button.current) button.current?.scrollIntoView({ block: 'nearest' });
  }, [open, inDraft]);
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
    <Badge
      asChild
      variant="secondary"
      className={cn(
        chip,
        'cursor-pointer hover:bg-accent hover:text-foreground',
        doubted && 'border-warning/60 bg-warning/20 text-foreground',
        // Highlighter, not the accent: the open claim is marked the way a
        // reader marks a line in a manual.
        open && 'bg-marker text-marker-foreground ring-1 ring-marker-line hover:bg-marker hover:text-marker-foreground',
      )}
    >
      <button
        ref={button}
        type="button"
        // Not an id: an answer may cite the same source twice, and two
        // elements with one id is broken HTML.
        data-cite={`${messageId}-${n}`}
        aria-label={[`Source ${n}: ${placeOf(source)}`, doubted].filter(Boolean).join('. ')}
        aria-pressed={open}
        title={[placeOf(source), doubted].filter(Boolean).join('\n')}
        onClick={(e) =>
          openProof({ messageId, sources: citedIn(messageId, sources), n, claim: claimAt(e.currentTarget), inDraft })
        }
      >
        {n}
        {doubted && '?'}
      </button>
    </Badge>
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
