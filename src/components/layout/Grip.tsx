import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { beside, usePanelStore } from '@/stores/panelStore';
import { cn } from '@/utils';

/** The line between the page and the tabs. Drag it, or use the arrow keys. A double click sets it back. */
export function Grip() {
  const at = usePanelStore((s) => s.at);
  const share = usePanelStore((s) => s.share[beside(s.at) ? 'beside' : 'stacked']);
  const setShare = usePanelStore((s) => s.setShare);
  const [held, setHeld] = useState(false);
  const across = beside(at);
  /** The tabs are before the line, not behind it. */
  const first = at === 'left' || at === 'top';

  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Captured, the drag goes on over a page preview, which is a frame.
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld(true);
    document.documentElement.dataset.resizing = '';
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!held) return;
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    const part = across ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height;
    setShare(first ? part : 1 - part);
  };
  const end = () => {
    setHeld(false);
    delete document.documentElement.dataset.resizing;
  };
  const key = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    setShare(share + by * (first ? 0.03 : -0.03));
  };

  return (
    <div
      role="separator"
      data-grip
      aria-orientation={across ? 'vertical' : 'horizontal'}
      aria-label="Resize the tabs"
      aria-valuenow={Math.round(share * 100)}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => setShare(undefined)}
      onKeyDown={key}
      className={cn('group/grip grid shrink-0 touch-none place-items-center outline-none', across ? 'w-2 cursor-col-resize' : 'h-2 cursor-row-resize')}
    >
      <span
        className={cn(
          'rounded-full bg-foreground/30 opacity-0 transition-opacity group-hover/grip:opacity-100 group-focus-visible/grip:bg-primary group-focus-visible/grip:opacity-100',
          across ? 'h-8.5 w-0.75' : 'h-0.75 w-8.5',
          held && 'bg-primary opacity-100',
        )}
      />
    </div>
  );
}
