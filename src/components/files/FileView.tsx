import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ExternalLink } from '@/components/icons';
import { MarkdownRenderer } from '@/components/chat/MessageBubbles';
import { placeOf } from '@/components/chat/Citations';
import { SaveButtons } from '@/components/chat/FileCard';
import { openInOwnProgram, Passage, ProofSteps, useProof, useProofKeys } from '@/components/chat/Passage';
import { PageStrip, TabBar } from '@/components/tabs/parts';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { describeDocument } from '@/services/documents';
import { drawPage, lookAt, readFileBytes, type FileLook } from '@/services/files';
import { clock, csvRows, extOf, kindOfFile, pagesOf, saidLine, shapeOf, sheetOf } from '@/services/fileText';
import { useThings } from '@/services/things';
import type { OpenFile, Tab } from '@/stores/tabs';
import { cn } from '@/utils';
import type { Doc } from '@/utils/docs';
import { findWords } from '@/utils/findWords';
import { Player } from './Player';
import { hold } from '@/utils/softly';

/** The window slows down when it holds more than this. The file itself has all of it. */
const MOST_LETTERS = 300_000;
/** Pages that are not near the screen are not drawn, so a book fits too. */
const MOST_IN_PAGES = 6_000_000;
const MOST_ROWS = 1000;

const PAPER = 'on-paper mx-auto w-full max-w-155 rounded-md bg-paper text-paper-foreground shadow-sm';

function Cut() {
  return <p className="py-4 text-center text-xs text-muted-foreground">This is only the first part. Open the file in its own program to see all of it.</p>;
}

/** One page, drawn when it comes near and let go when it is far away. */
function PdfPage({ objectId, n, size }: { objectId: string; n: number; size: [number, number] }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const eye = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '900px 0px' });
    eye.observe(box.current!);
    return () => eye.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let live = true;
    let made: string | null = null;
    drawPage(objectId, n, 1200).then(
      (u) => {
        made = u;
        if (live) setUrl(u);
        else URL.revokeObjectURL(u);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      setUrl(null);
      if (made) URL.revokeObjectURL(made);
    };
  }, [near, objectId, n]);
  return (
    <figure data-page={n} className="mx-auto w-full max-w-[56rem] scroll-mt-4">
      <div ref={box} style={{ aspectRatio: `${size[0]} / ${size[1]}` }} className="overflow-hidden rounded-md border border-black/10 bg-white shadow-sm dark:brightness-90">
        {url ? (
          <img src={url} alt={`Page ${n}`} className="size-full" />
        ) : failed ? (
          <p className="p-6 text-sm text-neutral-600">This page cannot be shown.</p>
        ) : (
          <Skeleton className="size-full rounded-none bg-neutral-100" />
        )}
      </div>
      <figcaption className="pt-1.5 text-center text-xs text-muted-foreground tabular-nums">{n}</figcaption>
    </figure>
  );
}

/** Plain words on paper. A Word file keeps its headings as "# ". */
function Words({ text }: { text: string }) {
  return (
    <div className="font-document text-[15px] leading-relaxed break-words">
      {text.split('\n').map((line, i) => {
        const head = line.match(/^(#{1,6}) (.+)/);
        if (head) return <h3 key={i} className={cn('mt-5 mb-2 font-semibold first:mt-0', head[1].length === 1 ? 'text-xl' : 'text-base')}>{head[2]}</h3>;
        return line.trim() ? <p key={i} className="mb-2 whitespace-pre-wrap">{line}</p> : <div key={i} className="h-2" />;
      })}
    </div>
  );
}

function Table({ name, rows }: { name: string; rows: string[][] }) {
  const [head, ...body] = rows;
  return (
    <section className="mb-6 last:mb-0">
      {name && <h3 className="mb-2 text-sm font-medium">{name}</h3>}
      {!head ? (
        <p className="text-sm text-muted-foreground">This sheet is empty.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="min-w-full border-collapse text-[13px] [&_tr:last-child>td]:border-b-0">
            <thead>
              <tr>
                {head.map((c, i) => (
                  <th key={i} className="border-b bg-muted px-3 py-2 text-left font-medium whitespace-nowrap">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.slice(0, MOST_ROWS).map((r, i) => (
                <tr key={i} className="hover:bg-accent/40">
                  {r.map((c, k) => (
                    <td key={k} className="border-b px-3 py-1.5 align-top">
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {body.length > MOST_ROWS && <Cut />}
    </section>
  );
}

/** A recording: its sound, and its words, which light up while they are said. */
function Sound({ file, text }: { file: OpenFile; text: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [at, setAt] = useState(-1);
  const now = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    readFileBytes(file.objectId!).then(
      (bytes) => {
        if (!live) return;
        made = URL.createObjectURL(new Blob([bytes], { type: 'audio/mp4' }));
        setSrc(made);
      },
      (e) => live && toast.error('Could not open the sound', { description: String(e) }),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file.objectId]);
  const said = useMemo(() => pagesOf(text).flatMap((p) => p.text.split('\n').flatMap((l) => saidLine(l) ?? [])), [text]);
  const next = said.findIndex((l) => l.at > at);
  const on = (next < 0 ? said.length : next) - 1;
  useEffect(() => {
    // Only while it plays: a person who reads must not be pulled away.
    if (audio.current && !audio.current.paused) now.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [on]);

  return (
    <>
      <div className="shrink-0 border-b p-4">
        {file.picture && <img src={file.picture} alt="" className="mx-auto mb-4 max-h-56 rounded-xl border shadow-sm" />}
        <div className="flex h-10 items-center">
          {src ? <Player src={src} audio={audio} onTime={setAt} /> : <Skeleton className="h-10 w-full rounded-full" />}
        </div>
        {file.picture && <p className="mt-3 text-xs text-muted-foreground">Anukri keeps the sound and the words of a video, and one picture. The video itself stays where it was.</p>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {said.map((l, i) => (
          <button
            key={i}
            ref={i === on ? now : undefined}
            type="button"
            onClick={() => {
              if (!audio.current) return;
              audio.current.currentTime = l.at;
              void audio.current.play();
            }}
            title={`Play from ${clock(l.at)}`}
            className={cn('flex w-full cursor-pointer gap-3 rounded-lg px-2 py-1.5 text-left text-sm leading-relaxed hover:bg-accent', i === on && 'bg-primary/10')}
          >
            <span className="w-11 shrink-0 pt-px text-right text-xs leading-relaxed text-muted-foreground tabular-nums">{clock(l.at)}</span>
            <span className="min-w-0">{l.text}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function Body({ file, text, sizes, asText, scroller, onScroll }: {
  file: OpenFile;
  text: string;
  sizes: [number, number][] | null;
  asText: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
}) {
  const shape = file.made ? 'markdown' : shapeOf(file.name);
  const drawn = shape === 'pages' && sizes && !asText;
  const most = shape === 'pages' ? MOST_IN_PAGES : MOST_LETTERS;
  const cut = text.length > most;
  const some = cut ? text.slice(0, most) : text;
  // A long text is not drawn again each time another page comes on the screen.
  const words = useMemo(
    () =>
      drawn ? (
        <div className="flex flex-col gap-4">
          {sizes.map((s, i) => (
            <PdfPage key={i} objectId={file.objectId!} n={i + 1} size={s} />
          ))}
        </div>
      ) : shape === 'table' ? (
        extOf(file.name) === 'csv' ? (
          <Table name="" rows={csvRows(some)} />
        ) : (
          pagesOf(some).map((p) => (
            <div key={p.n} data-page={p.n || undefined}>
              <Table {...sheetOf(p.text)} />
            </div>
          ))
        )
      ) : shape === 'code' ? (
        <pre className="overflow-x-auto rounded-lg border bg-(--code-bg) p-4 font-mono text-xs leading-relaxed text-(--code-fg)">{some}</pre>
      ) : shape === 'markdown' ? (
        <article className={cn(PAPER, 'px-6 pt-6.5 pb-8.5 font-document text-[15px] @xl/desk:px-11.5 @xl/desk:pt-10.5 @xl/desk:pb-12')}>
          <MarkdownRenderer content={some} />
        </article>
      ) : (
        <div className="flex flex-col gap-4">
          {pagesOf(some).map((p) => (
            <article key={p.n} data-page={p.n || undefined} className={cn(PAPER, 'scroll-mt-5 px-6 pt-6.5 pb-5 @xl/desk:px-11.5 @xl/desk:pt-9', p.n > 0 && '[contain-intrinsic-size:auto_600px] [content-visibility:auto]')}>
              <Words text={p.text} />
              {p.n > 0 && <p className="mt-4 text-right text-xs text-muted-foreground tabular-nums">{p.n}</p>}
            </article>
          ))}
        </div>
      ),
    [drawn, sizes, shape, some, file.name, file.objectId],
  );
  return (
    <div ref={scroller} data-scroll onScroll={onScroll} tabIndex={0} role="group" aria-label={file.name} className="@container/desk min-h-0 flex-1 overflow-y-auto bg-muted/70 p-5 outline-none">
      {words}
      {cut && !drawn && <Cut />}
    </div>
  );
}

/**
 * A file in a tab: a PDF as its pages, a table as a table, a recording with its
 * words. A source mark opens it too: then it stands at the words that prove
 * the claim, and they are marked.
 */
export function FileView({ tab }: { tab: Extract<Tab, { kind: 'file' }> }) {
  const { file, proof, page } = tab;
  const [look, setLook] = useState<FileLook | null>(null);
  const [text, setText] = useState<string | null>(file.made?.content ?? null);
  const [sizes, setSizes] = useState<[number, number][] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The words can be marked only in the text, not in the picture of a page.
  const [asText, setAsText] = useState(!!proof);
  const objectId = file.objectId;

  useEffect(() => {
    if (file.made || !objectId) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const fail = (e: unknown) => live && setError(e instanceof Error ? e.message : String(e));
    if (file.type === 'text') {
      // The older kind, kept as plain text.
      hold(invoke<string>('read_object_text', { id: objectId })).then((t) => live && setText(t), fail);
    } else {
      if (shapeOf(file.name) === 'pages') hold(invoke<[number, number][]>('pdf_pages', { objectId })).then((p) => live && setSizes(p), () => {});
      const load = async () => {
        const l = await lookAt(objectId);
        if (!live) return;
        setLook(l);
        // Opened from the message box while Anukri still reads it.
        if (l.status === 'reading') again = setTimeout(() => load().catch(fail), 1500);
        else if (l.status === 'failed') setError(l.error ?? 'This file could not be read.');
        else {
          const t = await invoke<string | null>('get_document_text', { objectId });
          if (live) setText(t ?? '');
        }
      };
      hold(load()).catch(fail);
    }
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [file.made, file.name, file.type, objectId]);

  const scroller = useRef<HTMLDivElement>(null);
  const [here, setHere] = useState(1);
  const onScroll = () => {
    const box = scroller.current!.getBoundingClientRect();
    const n = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(120, box.height / 3))?.closest('[data-page]')?.getAttribute('data-page');
    if (n) setHere(Number(n));
  };
  const follow = useRef(onScroll);
  follow.current = onScroll;
  const ready = text !== null || !!sizes;
  const shape = file.made ? 'markdown' : shapeOf(file.name);
  const total = sizes?.length ?? (shape === 'words' && text ? pagesOf(text).filter((p) => p.n > 0).length : 0);

  const known = useThings((s) => s.docs.find((d) => d.objectId === objectId));
  const count = known?.total || total;
  const go = (n: number) => {
    const box = scroller.current;
    if (!box) return;
    const el = box.querySelector(`[data-page="${n}"]`);
    // A Word file has parts and no pages: its place is about there.
    if (el) el.scrollIntoView({ block: 'start' });
    else if (count > 1) box.scrollTop = ((n - 1) / count) * box.scrollHeight;
  };
  // The same page, seen the other way.
  const keep = useRef(0);
  useEffect(() => {
    if (keep.current) go(keep.current);
    keep.current = 0;
  }, [asText]);
  // Once for each click. A tab that comes back to the front stays where it was.
  const gone = useRef(0);
  useEffect(() => {
    if (!page || !ready || gone.current === page.at) return;
    gone.current = page.at;
    go(page.n);
  }, [page, ready]);

  // Pages far off have no height until they come near, so the place can move
  // once more after a jump, without a scroll.
  useEffect(() => {
    const t = setTimeout(() => scroller.current && follow.current(), 150);
    return () => clearTimeout(t);
  }, [page, proof, ready, asText]);

  // The passage behind a mark in the answer.
  const found = useProof(proof);
  useProofKeys(!!proof);
  const [alone, setAlone] = useState(false);
  const shown = useRef('');
  useEffect(() => {
    setAlone(false);
    if (proof) setAsText(true);
  }, [proof?.messageId, proof?.n]);
  useEffect(() => {
    if (!found || !asText || text === null || !scroller.current) return;
    const page = found.page > 0 ? scroller.current.querySelector(`[data-page="${found.page}"]`) : null;
    const { source, part } = found;
    const range = findWords(page ?? scroller.current, part ? source.text.slice(...part) : source.text.slice(0, 120));
    if (!range) {
      // Another reading of the file, or a passage over two pages: the passage as the model had it.
      if (part) setAlone(true);
      else if (page) page.scrollIntoView({ block: 'start' });
      return;
    }
    const key = `${proof?.messageId} ${proof?.n} ${part}`;
    if (shown.current !== key) {
      // No words fit the claim: the page the source names, from its top.
      if (!part && page) page.scrollIntoView({ block: 'start' });
      else range.startContainer.parentElement?.scrollIntoView({ block: 'center' });
    }
    shown.current = key;
    if (!part) return;
    CSS.highlights.set('claim', new Highlight(range));
    return () => void CSS.highlights.delete('claim');
  }, [found, asText, text]);
  const showPassage = !!proof && !!found && (alone || !!error || shape === 'sound');

  const strip: Doc | null = count > 1 && shape !== 'table' ? (known ?? { name: file.name, objectId, unit: 'page', total: count, read: [], whole: false, about: '' }) : null;
  return (
    <>
      <TabBar>
        {strip && !showPassage ? (
          <>
            <span className="shrink-0 tabular-nums">
              {total > 1 ? `Page ${here} of ${total}` : look && describeDocument(look)}
            </span>
            <PageStrip doc={strip} here={total > 1 ? here : undefined} onPick={go} className="mx-1.5 min-w-6 flex-1" />
          </>
        ) : (
          <span className="mr-auto min-w-0 truncate">
            {showPassage && found ? placeOf(found.source) : file.made ? 'Made in this chat' : [kindOfFile(file.name), look?.status === 'ready' && describeDocument(look)].filter(Boolean).join(' · ')}
          </span>
        )}
        {proof && <ProofSteps proof={proof} />}
        {sizes && text && !showPassage && (
          <ToggleGroup type="single" variant="outline" size="sm" value={asText ? 'text' : 'pages'} onValueChange={(v) => {
            if (!v) return;
            keep.current = here;
            setAsText(v === 'text');
          }} aria-label="View" className="shrink-0">
            <ToggleGroupItem value="pages" className="h-7 px-2.5 text-xs">
              Pages
            </ToggleGroupItem>
            <ToggleGroupItem value="text" className="h-7 px-2.5 text-xs" title="The words Anukri read in this file">
              Text
            </ToggleGroupItem>
          </ToggleGroup>
        )}
        {file.made && <SaveButtons file={file.made} />}
        {objectId && look && (
          <Button variant="ghost" size="icon-sm" className="size-7 shrink-0" onClick={() => void openInOwnProgram(objectId, here)} aria-label="Open in its own program" title={shape === 'sound' ? 'Open the sound in your player' : 'Open in its own program'}>
            <ExternalLink />
          </Button>
        )}
      </TabBar>
      {showPassage ? (
        <Passage proof={proof} />
      ) : ready ? (
        shape === 'sound' ? (
          <Sound file={file} text={text ?? ''} />
        ) : (
          <Body file={file} text={text ?? ''} sizes={sizes} asText={asText} scroller={scroller} onScroll={onScroll} />
        )
      ) : (
        <div className="flex flex-1 items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground" role={error ? 'alert' : 'status'}>
          {error ?? (
            <>
              <Spinner className="size-4" />
              {look?.status === 'reading' ? 'Anukri is still reading this file.' : 'Opening'}
            </>
          )}
        </div>
      )}
    </>
  );
}
