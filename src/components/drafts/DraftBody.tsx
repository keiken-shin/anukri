import { useEffect, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { MarkdownRenderer } from '@/components/chat/MessageBubbles';
import { cn } from '@/utils';
import { changes } from './changes';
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
    box.current?.querySelector('ins, del')?.scrollIntoView({ block: 'center' });
  }, [before, after]);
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
}: {
  kind: string;
  language: string | null;
  content: string;
  /** The version before, for "Show what changed". */
  previous: string | null;
  showChanges: boolean;
  preview: boolean;
}) {
  const spec = kindOf(kind);
  const isCode = spec.save === 'text';

  if (isCode && preview && (language ?? '').toLowerCase() === 'html') {
    return (
      <div className="min-h-0 flex-1 p-3">
        <Preview html={content} />
      </div>
    );
  }

  return (
    // `overflow-auto` on both axes, and `min-w-0`, so a long line scrolls
    // inside the panel and can never widen the page (T9.26).
    <div className="min-h-0 min-w-0 flex-1 overflow-auto p-3" tabIndex={0}>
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
        <article className="on-paper mx-auto max-w-[44rem] rounded-md border border-black/5 bg-paper px-6 py-5 text-paper-foreground">
          {showChanges && previous !== null ? (
            <Changes before={previous} after={content} by={spec.compare} mono={false} />
          ) : (
            <div className="prose prose-sm max-w-none font-document text-[15px] text-paper-foreground">
              <MarkdownRenderer content={content} />
            </div>
          )}
        </article>
      )}
    </div>
  );
}
