import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Code2, ExternalLink, FileText, Maximize2, Minimize2, SoundIcon, X } from '@/components/icons';
import { MarkdownRenderer } from '@/components/chat/MessageBubbles';
import { SaveButtons } from '@/components/chat/FileCard';
import { SidePanel } from '@/components/layout/SidePanel';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { describeDocument } from '@/services/documents';
import { drawPage, lookAt, readFileBytes, type FileLook } from '@/services/files';
import { clock, csvRows, extOf, kindOfFile, pagesOf, saidLine, shapeOf, sheetOf } from '@/services/fileText';
import { useUiStore, type OpenFile } from '@/stores/uiStore';
import { cn } from '@/utils';
import { Player } from './Player';
import { hold } from '@/utils/softly';

/** The window slows down when it holds more than this. The file itself has all of it. */
const MOST_LETTERS = 300_000;
const MOST_ROWS = 1000;

const PAPER = 'on-paper mx-auto w-full max-w-[46rem] rounded-md border border-black/5 bg-paper text-paper-foreground shadow-sm';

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
    <figure className="mx-auto w-full max-w-[56rem]">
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

function Body({ file, text, sizes, asText }: { file: OpenFile; text: string; sizes: [number, number][] | null; asText: boolean }) {
  const shape = file.made ? 'markdown' : shapeOf(file.name);
  if (shape === 'sound') return <Sound file={file} text={text} />;
  const drawn = shape === 'pages' && sizes && !asText;
  const cut = text.length > MOST_LETTERS;
  const some = cut ? text.slice(0, MOST_LETTERS) : text;
  return (
    <div key={String(drawn)} tabIndex={0} role="group" aria-label={file.name} className="min-h-0 flex-1 overflow-y-auto bg-muted/40 p-4 outline-none">
      {drawn ? (
        <div className="flex flex-col gap-4">
          {sizes.map((s, i) => (
            <PdfPage key={i} objectId={file.objectId!} n={i + 1} size={s} />
          ))}
        </div>
      ) : shape === 'table' ? (
        extOf(file.name) === 'csv' ? (
          <Table name="" rows={csvRows(some)} />
        ) : (
          pagesOf(some).map((p) => <Table key={p.n} {...sheetOf(p.text)} />)
        )
      ) : shape === 'code' ? (
        <pre className="overflow-x-auto rounded-lg border bg-(--code-bg) p-4 font-mono text-xs leading-relaxed text-(--code-fg)">{some}</pre>
      ) : shape === 'markdown' ? (
        <article className={cn(PAPER, 'px-8 py-7 font-document text-[15px]')}>
          <MarkdownRenderer content={some} />
        </article>
      ) : (
        <div className="flex flex-col gap-4">
          {pagesOf(some).map((p) => (
            <article key={p.n} className={cn(PAPER, 'px-8 py-7')}>
              {p.n > 0 && <p className="mb-3 text-xs text-muted-foreground tabular-nums">Page {p.n}</p>}
              <Words text={p.text} />
            </article>
          ))}
        </div>
      )}
      {cut && !drawn && <Cut />}
    </div>
  );
}

/**
 * An attached file beside the chat, in the same slot as a draft or a source:
 * a PDF as its pages, a table as a table, a recording with its words.
 */
export function FilePanel() {
  const file = useUiStore((s) => s.file);
  const wide = useUiStore((s) => s.wide);
  const toggleWide = useUiStore((s) => s.toggleWide);
  const close = useUiStore((s) => s.closeFile);

  const [look, setLook] = useState<FileLook | null>(null);
  const [text, setText] = useState<string | null>(file?.made?.content ?? null);
  const [sizes, setSizes] = useState<[number, number][] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asText, setAsText] = useState(false);
  const objectId = file?.objectId;

  useEffect(() => {
    if (!file || file.made || !objectId) return;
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
  }, [file, objectId]);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || e.defaultPrevented || (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName)))) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, close]);

  if (!file) return null;
  const shape = file.made ? 'markdown' : shapeOf(file.name);
  const Icon = shape === 'sound' ? SoundIcon : shape === 'code' ? Code2 : FileText;
  const openIt = () =>
    invoke('open_source', { objectId, page: 1 }).catch((e) => toast.error('Could not open the file', { description: String(e) }));

  return (
    <SidePanel name="file" label="File" min={340} first="min(50%, 46rem)" fill={wide}>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium" title={file.name}>
            {file.name}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {file.made ? 'Made in this chat' : [kindOfFile(file.name), look?.status === 'ready' && describeDocument(look)].filter(Boolean).join(' · ')}
          </p>
        </div>
        {sizes && text && (
          <ToggleGroup type="single" variant="outline" size="sm" value={asText ? 'text' : 'pages'} onValueChange={(v) => v && setAsText(v === 'text')} aria-label="View">
            <ToggleGroupItem value="pages" className="px-2.5 text-xs">
              Pages
            </ToggleGroupItem>
            <ToggleGroupItem value="text" className="px-2.5 text-xs" title="The words Anukri read in this file">
              Text
            </ToggleGroupItem>
          </ToggleGroup>
        )}
        {file.made && <SaveButtons file={file.made} />}
        {look && (
          <Button variant="ghost" size="icon-sm" onClick={openIt} aria-label="Open in its own program" title={shape === 'sound' ? 'Open the sound in your player' : 'Open in its own program'}>
            <ExternalLink />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" onClick={toggleWide} aria-label={wide ? 'Show beside the chat' : 'Fill the page'} title={wide ? 'Show beside the chat' : 'Fill the page'}>
          {wide ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={close} aria-label="Close" title="Close (Esc)">
          <X />
        </Button>
      </div>
      {text !== null || sizes ? (
        <Body file={file} text={text ?? ''} sizes={sizes} asText={asText} />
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
    </SidePanel>
  );
}
