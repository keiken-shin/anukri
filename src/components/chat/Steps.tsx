import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronRight,
  CircleX,
  Code2,
  DraftsIcon,
  FileText,
  Folder,
  Globe,
  ListChecks,
  ListPlus,
  MemoryIcon,
  Pencil,
  Search,
  Wrench,
  type Icon,
} from '@/components/icons';
import { cn } from '@/utils';
import { toolDid, toolDoing, whatWasDone } from '@/utils/toolWords';
import { pagesOf, span, stepRows, toolLine, type Call, type Row, type StepEvent, type Thought } from '@/utils/stepRows';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { MarkdownRenderer } from './MessageBubbles';

export type { StepEvent };

const ICONS: Record<string, Icon> = {
  web_search: Globe,
  read_link: Globe,
  list_dir: Folder,
  glob_files: Search,
  grep_files: Search,
  search_documents: Search,
  find_in_documents: Search,
  read_file: FileText,
  read_document: FileText,
  edit_file: Pencil,
  write_file: Pencil,
  run_command: Code2,
  write_draft: DraftsIcon,
  edit_draft: DraftsIcon,
  create_file: DraftsIcon,
  memory_append: MemoryIcon,
  memory_replace: MemoryIcon,
  set_tasks: ListChecks,
  read_work_notes: ListPlus,
};

/** Raw text or JSON a tool returned, in a small scrolling box. */
function RawResult({ text }: { text: string }) {
  return (
    <ScrollArea className="rounded-md border bg-muted/40 [&>[data-slot=scroll-area-viewport]]:max-h-60">
      <pre className="m-0 p-3 font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">{text}</pre>
    </ScrollArea>
  );
}

/**
 * A tool's result as text a person can read: its longest piece of text when it
 * has one (a file, the output of a command), else one line for each part.
 */
function resultText(v: unknown, depth = 0): string {
  if (v === null || typeof v !== 'object') return String(v ?? '');
  const pad = '  '.repeat(depth);
  if (Array.isArray(v)) return v.map((x) => `${pad}${resultText(x, depth).trimStart()}`).join('\n');
  return Object.entries(v)
    .filter(([, x]) => x !== null && x !== '' && !(Array.isArray(x) && x.length === 0))
    .map(([k, x]) => {
      const text = resultText(x, depth + 1);
      return `${pad}${k.replace(/_/g, ' ')}:${text.includes('\n') ? '\n' : ' '}${text.includes('\n') ? text : text.trimStart()}`;
    })
    .join('\n');
}

function parse(content: string): any {
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/** The parts of a result that can be counted, and what one is called. */
const COUNTED: [string, string, string][] = [
  ['passages', 'passage', 'passages'],
  ['places', 'place', 'places'],
  ['pages', 'page', 'pages'],
  ['results', 'result', 'results'],
  ['matches', 'match', 'matches'],
  ['files', 'file', 'files'],
  ['entries', 'item', 'items'],
];

/** What a call gave back, in a word or two. */
function outcome(content: string): { text: string; bad?: boolean } | null {
  const r = parse(content);
  if (!r || typeof r !== 'object') return null;
  if (typeof r.error === 'string') return { text: 'Did not work', bad: true };
  const kind = COUNTED.find(([key]) => Array.isArray(r[key]));
  if (kind) {
    const n = r[kind[0]].length;
    return { text: n === 0 ? 'Nothing found' : `${n} ${n === 1 ? kind[1] : kind[2]}` };
  }
  return typeof r.status === 'string' && /no results/i.test(r.status) ? { text: 'Nothing found' } : null;
}

/** One thing that was found: where it is from, and how it starts. */
function Found({ from, text, href }: { from: string; text?: string; href?: string }) {
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      {href && /^https?:/i.test(href) ? (
        <a href={href} target="_blank" rel="noreferrer" className="block truncate text-xs font-medium text-foreground hover:underline" title={href}>
          {from}
        </a>
      ) : (
        <p className="truncate text-xs font-medium text-foreground">{from}</p>
      )}
      {text && <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{text}</p>}
    </li>
  );
}

function Result({ content, name }: { content: string; name?: string }) {
  const r = parse(content);
  if (!r || typeof r !== 'object') return <RawResult text={content} />;
  if (typeof r.error === 'string') return <p className="text-xs break-words text-destructive">{r.error}</p>;

  const passages = r.passages ?? r.places ?? r.pages;
  if (Array.isArray(passages) && passages.length > 0) {
    return (
      <ul className="divide-y">
        {passages.map((p: any, i: number) => (
          <Found key={i} from={p.from ?? 'A document'} text={p.text} />
        ))}
      </ul>
    );
  }
  if (name === 'web_search' && Array.isArray(r.results) && r.results.length > 0) {
    return (
      <ul className="divide-y">
        {r.results.map((p: any, i: number) => (
          <Found key={i} from={p.title || p.url} text={p.snippet} href={p.url} />
        ))}
      </ul>
    );
  }
  if (name === 'read_link' && typeof r.text === 'string') {
    return (
      <div className="flex flex-col gap-2">
        <a
          href={/^https?:/i.test(r.url) ? r.url : `https://${r.url}`}
          target="_blank"
          rel="noreferrer"
          className="truncate text-xs font-medium hover:underline"
        >
          {r.title || r.url}
        </a>
        <RawResult text={r.text} />
      </div>
    );
  }
  return <RawResult text={resultText(r)} />;
}

/** A step on the line: something that was done has a sign, a thought a dot. */
function Step({ sign: Sign, busy, bad, children }: { sign?: Icon; busy?: boolean; bad?: boolean; children: ReactNode }) {
  return (
    // The line runs from under this sign to the next one, and ends at the last.
    <li className="relative flex gap-3 pb-3 before:absolute before:top-6 before:bottom-0 before:left-3 before:w-px before:bg-border last:pb-0 last:before:hidden">
      <span className="flex size-6 shrink-0 items-center justify-center">
        {busy ? (
          <Spinner className="size-3.5 text-muted-foreground" />
        ) : Sign ? (
          <span className={cn('flex size-6 items-center justify-center rounded-full bg-muted text-foreground', bad && 'bg-destructive/10 text-destructive')}>
            {bad ? <CircleX className="size-3.5" /> : <Sign className="size-3.5" />}
          </span>
        ) : (
          <span className="size-1.5 rounded-full bg-muted-foreground/50" />
        )}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

const isCall = (x: Call | Thought): x is Call => x.type === 'call';

/** A line that opens. What it was done to gives way, the count stays. */
function Line({ did, what, end, bad, children }: { did: string; what?: string; end?: string; bad?: boolean; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group/tool flex min-h-6 w-full cursor-pointer items-baseline gap-2 rounded-md text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="min-w-0 truncate py-0.5" title={what}>
          <span className="font-medium">{did}</span>
          {what && <span className="text-muted-foreground"> {what}</span>}
        </span>
        {end && <span className={cn('ml-auto shrink-0 text-xs text-muted-foreground tabular-nums', bad && 'text-destructive')}>{end}</span>}
        <ChevronRight
          className={cn('size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-data-[state=open]/tool:rotate-90', !end && 'ml-auto')}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1.5 pb-1">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** The single calls behind a line, and what the model thought between them. */
function Inside({ items }: { items: (Call | Thought)[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((x) => {
        if (!isCall(x)) return <li key={x.id}><ShortThought content={x.content} /></li>;
        const pages = pagesOf(x.result);
        const got = outcome(x.result ?? '');
        const { did, what } = toolLine(x.name, [x]);
        return (
          <li key={x.id}>
            <Line did={pages ? span(pages.unit, pages.first, pages.last).replace(/^p/, 'P') : did} what={pages ? undefined : what} end={pages ? undefined : got?.text} bad={got?.bad}>
              <Result content={x.result ?? ''} name={x.name} />
            </Line>
          </li>
        );
      })}
    </ul>
  );
}

/** Reads of one document: they count up while it works. */
function ReadStep({ row }: { row: Extract<Row, { type: 'read' }> }) {
  const all = row.total > 0 && row.numbers.length >= row.total;
  const count = row.active
    ? `${row.latest}${row.total ? ` of ${row.total}` : ''}`
    : all
      ? `all ${row.total} ${row.unit}s`
      : `${row.numbers.length}${row.total ? ` of ${row.total}` : ''} ${row.unit}s`;
  return (
    <Step sign={FileText} busy={row.active}>
      <Line did={row.active ? 'Reading' : 'Read'} what={row.file} end={count}>
        <Inside items={row.inside} />
      </Line>
      {row.active && row.total > 0 && <Progress className="mt-1 h-1" value={(100 * row.numbers.length) / row.total} aria-label={`${row.numbers.length} of ${row.total} ${row.unit}s read`} />}
    </Step>
  );
}

function ToolStep({ row }: { row: Extract<Row, { type: 'tool' }> }) {
  const calls = row.inside.filter(isCall);
  if (row.active || row.waiting) {
    return (
      <Step busy={row.active}>
        <p className={cn('truncate py-0.5 text-sm', row.waiting && 'text-muted-foreground')}>
          {row.active ? toolDoing(row.name) : `Next: ${toolDid(row.name, calls[0].args)}`}
        </p>
      </Step>
    );
  }
  const { did, what } = toolLine(row.name, calls);
  const got = calls.map((c) => outcome(c.result ?? ''));
  const failed = got.filter((g) => g?.bad).length;
  const single = calls.length === 1;
  return (
    // Red only when nothing of it worked: one miss of many is no failure.
    <Step sign={ICONS[row.name] ?? Wrench} bad={failed === calls.length}>
      <Line did={did} what={what} end={single ? got[0]?.text : failed ? `${failed} did not work` : undefined} bad={single && got[0]?.bad}>
        {single && row.inside.length === 1 ? <Result content={calls[0].result ?? ''} name={row.name} /> : <Inside items={row.inside} />}
      </Line>
    </Step>
  );
}

/** A thought that is over: its first line, and all of it on a click. */
function ShortThought({ content }: { content: string }) {
  const [open, setOpen] = useState(false);
  const first = content.trim().replace(/[*_`#]/g, '').split('\n')[0];
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      className={cn(
        'block w-full cursor-pointer rounded-md text-left text-[13px] leading-6 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        open ? 'whitespace-pre-wrap' : 'truncate',
      )}
    >
      {open ? content.trim() : first}
    </button>
  );
}

/** While it thinks only the last lines are on screen, so only these are drawn. */
const LIVE_CHARS = 1200;

/** The model's own thinking: smaller and quieter than what it did. */
function ThoughtStep({ content, live }: { content: string; live?: boolean }) {
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el && !all) setLong(el.scrollHeight > el.clientHeight + 4);
  }, [content, all]);

  return (
    <Step>
      <div
        ref={box}
        className={cn(
          'text-muted-foreground',
          !all && 'max-h-[4.5rem] overflow-hidden',
          // Fades the text itself, so it fits on any ground.
          !all && long && (live ? '[mask-image:linear-gradient(to_top,black_55%,transparent)]' : '[mask-image:linear-gradient(to_bottom,black_55%,transparent)]'),
          // While it thinks, the newest line is the one to see.
          !all && live && 'flex flex-col-reverse',
        )}
      >
        <div className="prose prose-sm max-w-none text-[13px] leading-6 text-muted-foreground prose-p:my-0 prose-p:not-first:mt-2">
          <MarkdownRenderer content={live && !all ? content.slice(-LIVE_CHARS).trim() : content.trim()} />
        </div>
      </div>
      {long && !live && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-0.5 cursor-pointer text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {all ? 'Show less' : 'Show more'}
        </button>
      )}
    </Step>
  );
}

/**
 * What the model did before it answered (T8.17). Closed, one line says it in
 * words; open, every action is a row with its sign and what it gave back, and
 * the thinking stands between them in small, quiet text.
 */
export function Steps({
  events,
  working,
  thinking,
  writing,
  notes,
  time,
  children,
}: {
  events: StepEvent[];
  working: boolean;
  /** The model is thinking right now. */
  thinking: boolean;
  /** The answer itself is coming. */
  writing?: boolean;
  /** What went into the work notes in this answer. */
  notes?: string[];
  /** How long it took, once it is done. */
  time?: string;
  /** The record of the run, at the end of the list. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Open while the model thinks, so the work is visible.
  useEffect(() => {
    if (thinking) setOpen(true);
  }, [thinking]);
  // And closed when the answer is done: from then on the answer is what
  // matters, and the steps are one click away.
  useEffect(() => {
    if (!working) setOpen(false);
  }, [working]);

  const rows = stepRows(events, { working, writing, notes });
  const newest = events.filter((e) => e.type === 'thought').pop()?.id;
  const active = rows.find((r) => (r.type === 'read' || r.type === 'tool') && r.active);
  // Closed, it says what happens now.
  const doing = open ? undefined : active?.type === 'read' ? `Reading ${active.file}, ${active.latest}${active.total ? ` of ${active.total}` : ''}` : active?.type === 'tool' ? toolDoing(active.name) : undefined;
  const names = rows.flatMap((r) => (r.type === 'read' ? ['read_document'] : r.type === 'tool' && !r.active && !r.waiting ? [r.name] : []));
  const pages = rows.reduce((n, r) => n + (r.type === 'read' ? r.numbers.length : 0), 0);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mb-3">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className="group/steps -ml-1.5 h-8 max-w-full justify-start gap-1.5 px-1.5 text-sm font-normal text-muted-foreground has-[>svg]:px-1.5"
        >
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/steps:rotate-90" />
          <span className="truncate">{doing ?? whatWasDone(names, pages)}</span>
          {time && <span className="shrink-0 text-xs tabular-nums opacity-70">{time}</span>}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2 pb-1">
        <StepList rows={rows} newest={newest}>
          {!working && children && <Step sign={Check}>{children}</Step>}
        </StepList>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** `newest`: the thought that is shown in full. */
export function StepList({ rows, newest, children }: { rows: Row[]; newest?: string; children?: ReactNode }) {
  return (
    <ol>
      {rows.map((r) => {
        switch (r.type) {
          case 'thought':
            return r.id === newest ? <ThoughtStep key={r.id} content={r.content} live={r.live} /> : <Step key={r.id}><ShortThought content={r.content} /></Step>;
          case 'read':
            return <ReadStep key={r.id} row={r} />;
          case 'tool':
            return <ToolStep key={r.id} row={r} />;
          case 'skipped':
            return (
              <Step key={r.id}>
                <p className="truncate py-0.5 text-sm text-muted-foreground">{r.text}</p>
              </Step>
            );
          case 'noted':
            return (
              <Step key={r.id} sign={ListPlus}>
                <Line did={r.notes.length === 1 ? 'Noted 1 finding' : `Noted ${r.notes.length} findings`}>
                  <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
                    {r.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </Line>
              </Step>
            );
        }
      })}
      {children}
    </ol>
  );
}
