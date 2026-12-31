import { useEffect, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { Source } from '@/components/chat/Citations';
import type { Doubt } from '@/components/chat/doubts';
import { MarkdownRenderer } from '@/components/chat/MessageBubbles';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils';
import { blockChanges, changes } from './changes';
import { DiagramView, mistakeIn, useDrawing } from './Diagram';
import { kindOf } from './kinds';

/** Model-written HTML runs on its own origin with no network (core/canvas.rs). */
export function Preview({ html }: { html: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    invoke('canvas_show', { html }).then(() => {
      // A new path each time makes the frame load the new page.
      if (live) setSrc(convertFileSrc(String(Date.now()), 'canvas'));
    });
    return () => {
      live = false;
    };
  }, [html]);
  if (!src) return null;
  return (
    <iframe
      src={src}
      className="size-full rounded-md border-none bg-white"
      title="Preview"
      sandbox="allow-scripts allow-forms allow-modals"
    />
  );
}

/** What changed since the version before: added text marked, removed text struck. */
function Changes({ before, after, by, mono }: { before: string; after: string; by: 'words' | 'lines'; mono: boolean }) {
  // Bring the first change into view: in a long draft it is often far below.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mono) box.current?.querySelector('ins, del')?.scrollIntoView({ block: 'center' });
  }, [before, after, mono]);
  return (
    <div ref={box} className={cn('whitespace-pre-wrap break-words', mono ? 'font-mono text-xs leading-relaxed' : 'font-document text-[15px] leading-relaxed')}>
      {changes(before, after, by).map((p, i) =>
        p.added ? (
          <ins key={i} className="rounded-sm bg-success/35 px-0.5 text-inherit no-underline shadow-[0_2px_0_var(--color-success)]">
            {p.text}
          </ins>
        ) : p.removed ? (
          <del key={i} className="mr-0.5 rounded-sm bg-destructive/15 px-0.5 text-destructive">
            {p.text}
          </del>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </div>
  );
}

/** The same for a document, block by block, each one still formatted (T7.16). */
function DocumentChanges({ before, after }: { before: string; after: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('[data-change]')?.scrollIntoView({ block: 'center' });
  }, [before, after]);
  return (
    <div ref={box}>
      {blockChanges(before, after).map((b, i) =>
        b.kind === 'same' ? (
          <div key={i} className={cn(PROSE, 'mb-4 last:mb-0')}>
            <MarkdownRenderer content={b.after} />
          </div>
        ) : b.kind === 'edited' ? (
          <div key={i} data-change className="mb-4 last:mb-0">
            <Changes before={b.before} after={b.after} by="words" mono={false} />
          </div>
        ) : (
          <div
            key={i}
            data-change
            className={cn(
              PROSE,
              '-mx-3 mb-4 rounded-md px-3 py-1.5',
              b.kind === 'added' ? 'bg-success/20' : 'bg-destructive/10 line-through decoration-destructive/60',
            )}
          >
            <span className="sr-only">{b.kind === 'added' ? 'Added:' : 'Removed:'}</span>
            <MarkdownRenderer content={b.kind === 'added' ? b.after : b.before} />
          </div>
        ),
      )}
    </div>
  );
}

/** A diagram as it looks, or what is wrong with its text. */
export function DiagramBody({ source, title, wait, onFix }: { source: string; title: string; wait?: number; onFix?: (error: string) => void }) {
  const { drawing, error } = useDrawing(source, wait, true);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && (
        <div role="status" className="flex items-center justify-between gap-3 border-b bg-destructive/5 px-3 py-2 text-xs">
          <span title={error}>
            {mistakeIn(error)}
            {drawing && <span className="text-muted-foreground"> Below is the last one that could be drawn.</span>}
          </span>
          {onFix && (
            <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => onFix(error)}>
              Ask to fix it
            </Button>
          )}
        </div>
      )}
      {drawing ? (
        <DiagramView drawing={drawing} title={title} />
      ) : (
        error && <pre className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed" tabIndex={0}>{source}</pre>
      )}
    </div>
  );
}

const PROSE = 'prose prose-sm max-w-none font-document text-[15px] text-paper-foreground';

/**
 * The text of one version, drawn the way its kind is read: a document on
 * paper in the reading face, code in a box that scrolls both ways.
 */
export function DraftBody({
  kind,
  language,
  content,
  previous,
  showChanges,
  preview,
  title,
  id,
  sources = null,
  doubts,
  onFix,
}: {
  kind: string;
  language: string | null;
  content: string;
  /** The version before, for "Show what changed". */
  previous: string | null;
  showChanges: boolean;
  preview: boolean;
  title: string;
  /** The version, for the marks in it. */
  id: string;
  sources?: Source[] | null;
  doubts?: Doubt[];
  /** Puts a diagram's mistake in the message box. */
  onFix?: (error: string) => void;
}) {
  const spec = kindOf(kind);
  const isCode = spec.save !== 'document';

  if (spec.save === 'picture' && preview) return <DiagramBody key={title} source={content} title={title} onFix={onFix} />;

  if (isCode && preview && (language ?? '').toLowerCase() === 'html') {
    return (
      <div className="min-h-0 flex-1 p-3">
        <Preview html={content} />
      </div>
    );
  }

  return (
    // `overflow-auto` on both axes, and `min-w-0`, so a long line scrolls
    // inside the panel and can never widen the page (T9.26). `relative` keeps
    // the hidden words inside too, or the whole panel scrolls with them.
    <div className={cn("@container/desk relative min-h-0 min-w-0 flex-1 overflow-auto", isCode ? "p-3" : "bg-muted/70 p-5")} tabIndex={0}>
      {isCode ? (
        <pre className="w-max min-w-full rounded-md border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
          {showChanges && previous !== null ? (
            <Changes before={previous} after={content} by={spec.compare} mono />
          ) : (
            <code>{content}</code>
          )}
        </pre>
      ) : (
        // Paper, as a passage is: the draft is a piece of writing, not chat.
        <article className="on-paper mx-auto max-w-155 rounded-md bg-paper px-6 pt-6.5 pb-8.5 text-paper-foreground shadow-sm @xl/desk:px-11.5 @xl/desk:pt-10.5 @xl/desk:pb-12">
          {showChanges && previous !== null ? (
            <DocumentChanges before={previous} after={content} />
          ) : (
            <div className={PROSE}>
              <MarkdownRenderer content={content} messageId={id} sources={sources} doubts={doubts} inDraft />
            </div>
          )}
        </article>
      )}
    </div>
  );
}
