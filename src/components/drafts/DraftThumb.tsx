import type { ReactNode } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { MarkdownRenderer } from '@/components/chat/MessageBubbles';
import type { Draft } from '@/stores/draftStore';
import { cn } from '@/utils';
import { asUrl } from '@/services/diagram';
import { useDrawing } from './Diagram';
import { isDiagram, isPage, kindOf } from './kinds';

/** Draws its content as if there were `by` times more room, then shrinks it. */
function Shrunk({ by, className, children }: { by: number; className?: string; children: ReactNode }) {
  return (
    <div className={cn('origin-top-left', className)} style={{ width: `${by * 100}%`, height: `${by * 100}%`, transform: `scale(${1 / by})` }}>
      {children}
    </div>
  );
}

/** The whole diagram: its top alone says little. */
function Drawn({ source }: { source: string }) {
  const { drawing } = useDrawing(source);
  return drawing && <img src={asUrl(drawing.svg)} alt="" className="arrive size-full object-contain p-2" />;
}

/**
 * The top of a draft, small, as it looks when it is open (T8.16): a sheet that
 * comes up from the bottom edge of its tile. For the eye only.
 */
export function DraftThumb({ draft, active }: { draft: Draft; active?: boolean }) {
  const code = kindOf(draft.kind).save === 'text';
  const drawn = isDiagram(draft);
  return (
    <div
      aria-hidden
      inert
      className={cn(
        'pointer-events-none aspect-[4/3] overflow-hidden rounded-xl border bg-muted/50 px-4 pt-4 transition-colors duration-100 group-hover/tile:bg-muted',
        active && 'border-primary ring-2 ring-primary/25',
      )}
    >
      <div className={cn('h-full overflow-hidden rounded-t-md border border-b-0 shadow-sm', code && !isPage(draft) ? 'bg-card' : 'on-paper border-black/5 bg-paper text-paper-foreground')}>
        {drawn ? (
          <Drawn source={draft.excerpt} />
        ) : isPage(draft) ? (
          <Shrunk by={4.5}>
            {/* The page itself, from the app's own store and with no network
                (core/canvas.rs). `lazy`: only the ones near the screen run. */}
            <iframe
              src={convertFileSrc(`draft/${draft.id}/${draft.latest}`, 'canvas-thumb')}
              loading="lazy"
              tabIndex={-1}
              title=""
              sandbox="allow-scripts"
              className="size-full border-none bg-white"
            />
          </Shrunk>
        ) : code ? (
          <Shrunk by={2} className="p-5">
            <pre className="font-mono text-xs leading-relaxed text-muted-foreground">{draft.excerpt}</pre>
          </Shrunk>
        ) : (
          <Shrunk by={2.4} className="px-8 py-7">
            <div className="prose prose-sm max-w-none font-document text-[15px] text-paper-foreground">
              {/* Too small to press, so the source marks are only noise. */}
              <MarkdownRenderer content={draft.excerpt.replace(/ ?\[\d{1,3}\](?!\()/g, '')} />
            </div>
          </Shrunk>
        )}
      </div>
    </div>
  );
}
