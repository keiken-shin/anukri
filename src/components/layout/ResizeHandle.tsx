import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@/utils';

const STEP = 24;

/**
 * The gap beside a panel, to drag it wider or narrower (T8.18). A double click
 * puts the first width back, and the arrow keys work when it has the focus.
 */
export function ResizeHandle({
  label,
  side,
  min,
  max,
  measure,
  onWidth,
  className,
}: {
  label: string;
  /** Which side of the window the panel is on. */
  side: 'left' | 'right';
  min: number;
  /** Asked when a drag starts: it depends on the window. */
  max: () => number;
  /** How wide the panel is now. */
  measure: () => number;
  /** `undefined`: the first width again. */
  onWidth: (width: number | undefined) => void;
  className?: string;
}) {
  const from = useRef<{ x: number; width: number; max: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const grow = side === 'left' ? 1 : -1;
  const within = (width: number, most: number) => Math.round(Math.max(min, Math.min(most, width)));

  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Captured, the drag goes on over a page preview, which is a frame.
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = { x: e.clientX, width: measure(), max: max() };
    setDragging(true);
    document.documentElement.dataset.resizing = '';
  };
  const move = (e: PointerEvent) => {
    if (from.current) onWidth(within(from.current.width + grow * (e.clientX - from.current.x), from.current.max));
  };
  const end = () => {
    from.current = null;
    setDragging(false);
    delete document.documentElement.dataset.resizing;
  };
  const key = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? STEP : e.key === 'ArrowLeft' ? -STEP : 0;
    if (!by) return;
    e.preventDefault();
    onWidth(within(measure() + grow * by, max()));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onWidth(undefined)}
      onKeyDown={key}
      className={cn(
        'group/resize absolute inset-y-0 z-20 flex w-2 cursor-col-resize touch-none justify-center outline-none',
        className,
      )}
    >
      <span
        className={cn(
          'my-3 w-0.5 rounded-full bg-transparent transition-colors group-hover/resize:bg-border group-focus-visible/resize:bg-ring',
          dragging && 'bg-primary! ',
        )}
      />
    </div>
  );
}
