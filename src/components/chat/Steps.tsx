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
  MemoryIcon,
  Pencil,
  Search,
  Wrench,
  type Icon,
} from '@/components/icons';
import { cn } from '@/utils';
import { toolDoing, toolWords, whatWasDone } from '@/utils/toolWords';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { MarkdownRenderer } from './MessageBubbles';

/** What came before an answer: a thought, or tools that were called together. */
export type StepEvent =
  | { type: 'thought'; id: string; content: string; live?: boolean }
  | { type: 'tool_call'; id: string; calls: any[]; results: any[] }
  | { type: 'tool_result'; id: string; content: string; name?: string };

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

function ToolStep({ call, result }: { call: any; result?: { content: string; name?: string } }) {
  const name = call?.function?.name ?? result?.name ?? '';
  const { did, what } = toolWords(name, call?.function?.arguments);
  const got = result && outcome(result.content);
  // No result yet: it is still asking or working, so it has not done it.
  if (!result) {
    return (
      <Step busy>
        <p className="py-0.5 text-sm">{toolDoing(name)}</p>
      </Step>
    );
  }
  return (
    <Step sign={ICONS[name] ?? Wrench} bad={got?.bad}>
      <Collapsible>
        <CollapsibleTrigger className="group/tool flex min-h-6 w-full cursor-pointer items-baseline gap-2 rounded-md text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 truncate py-0.5">
            <span className="font-medium">{did}</span>
            {what && <span className="text-muted-foreground"> {what}</span>}
          </span>
          {got && <span className={cn('ml-auto shrink-0 text-xs text-muted-foreground', got.bad && 'text-destructive')}>{got.text}</span>}
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-data-[state=open]/tool:rotate-90',
              !got && 'ml-auto',
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-1.5 pb-1">
          <Result content={result.content} name={name} />
        </CollapsibleContent>
      </Collapsible>
    </Step>
  );
}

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
          <MarkdownRenderer content={content.trim()} />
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
  time,
  children,
}: {
  events: StepEvent[];
  working: boolean;
  /** The model is thinking right now. */
  thinking: boolean;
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

  const last = events[events.length - 1];
  // A call without its result is still asking or working, so it is not done.
  const doing = working && last?.type === 'tool_call' ? last.calls[last.results.length] : undefined;
  const names = events.flatMap((e) => (e.type === 'tool_call' ? e.calls.map((c) => c?.function?.name ?? '') : e.type === 'tool_result' ? [e.name ?? ''] : []));

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mb-3">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className="group/steps -ml-1.5 h-8 max-w-full justify-start gap-1.5 px-1.5 text-sm font-normal text-muted-foreground has-[>svg]:px-1.5"
        >
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/steps:rotate-90" />
          <span className="truncate">{doing ? toolDoing(doing?.function?.name ?? null) : whatWasDone(names)}</span>
          {time && <span className="shrink-0 text-xs tabular-nums opacity-70">{time}</span>}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2 pb-1">
        <ol>
          {events.map((e) =>
            e.type === 'thought' ? (
              <ThoughtStep key={e.id} content={e.content} live={e.live} />
            ) : e.type === 'tool_result' ? (
              <ToolStep key={e.id} call={{ function: { name: e.name } }} result={e} />
            ) : (
              e.calls.map((c, i) => (
                <ToolStep key={c?.id ?? `${e.id}-${i}`} call={c} result={e.results.find((r) => r.tool_call_id === c?.id) ?? (c?.id ? undefined : e.results[i])} />
              ))
            ),
          )}
          {!working && children && <Step sign={Check}>{children}</Step>}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}
