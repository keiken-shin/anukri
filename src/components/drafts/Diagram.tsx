import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Minus, Plus } from '@/components/icons';
import { asUrl, drawDiagram, PAPER, type Drawing } from '@/services/diagram';
import { hold } from '@/utils/softly';

// Drawing is hard work for the one thread that also moves the screen. So the
// small ones take turns, and one whose page is gone is not drawn at all.
let turn = Promise.resolve();

/**
 * The drawing of a text. While the text changes, the last good one stays.
 * `must`: what shows it waits for the picture, instead of a sheet that is empty at first.
 */
export function useDrawing(source: string, wait = 0, must = false) {
  const [state, setState] = useState<{ drawing: Drawing | null; error: string | null }>({ drawing: null, error: null });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      const draw = () =>
        drawDiagram(source).then(
          (drawing) => live && setState({ drawing, error: null }),
          (e: Error) => live && setState((s) => ({ ...s, error: e.message })),
        );
      if (must) void hold(draw());
      else
        turn = turn.then(async () => {
          if (!live) return;
          await draw();
          await new Promise((r) => setTimeout(r));
        });
    }, wait);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [source, wait, must]);
  return state;
}

/** "Parse error on line 3: ..." in our words. */
export function mistakeIn(error: string): string {
  const line = error.match(/line (\d+)/i)?.[1];
  return line ? `Line ${line} has a mistake, so this diagram cannot be drawn.` : 'This text has a mistake, so it cannot be drawn.';
}

/** Kept free under a diagram, or the zoom buttons cover its last box. */
const FOOT = 48;

const STEPS = [0.25, 0.35, 0.5, 0.7, 1, 1.4, 2, 2.8, 4];

/**
 * A diagram on paper. It starts as large as the panel lets it, and never
 * larger than it was drawn. Then the person can come closer.
 */
export function DiagramView({ drawing, title }: { drawing: Drawing; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  // null: as large as fits.
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  const fits = Math.min(1, room.w / drawing.width, (room.h - FOOT) / drawing.height);
  const scale = zoom ?? fits;
  const closer = STEPS.find((s) => s > scale * 1.05);
  const away = STEPS.filter((s) => s < scale * 0.95).pop();
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={box} tabIndex={0} aria-label={`Diagram: ${title}`} role="group" style={{ background: PAPER }} className="absolute inset-3 overflow-auto rounded-md border border-black/5 dark:brightness-90">
        <div style={{ paddingBottom: FOOT }} className="flex min-h-full min-w-full w-max items-center justify-center">
          {room.w > 0 && <img src={asUrl(drawing.svg)} alt={title} width={drawing.width * scale} height={drawing.height * scale} className="max-w-none" />}
        </div>
      </div>
      <div className="absolute right-6 bottom-6 flex items-center rounded-lg border bg-card p-0.5 shadow-sm">
        <Button variant="ghost" size="icon-sm" disabled={!away} onClick={() => setZoom(away!)} aria-label="Smaller" title="Smaller">
          <Minus />
        </Button>
        <Button variant="ghost" size="sm" className="min-w-14 px-1 font-mono text-xs tabular-nums" onClick={() => setZoom(null)} title="Fit in the panel">
          {Math.round(scale * 100)}%
        </Button>
        <Button variant="ghost" size="icon-sm" disabled={!closer} onClick={() => setZoom(closer!)} aria-label="Larger" title="Larger">
          <Plus />
        </Button>
      </div>
    </div>
  );
}
