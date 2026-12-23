import { useRef, type ReactNode } from 'react';
import { usePanelStore, type PanelName } from '@/stores/panelStore';
import { cn } from '@/utils';
import { ResizeHandle } from './ResizeHandle';

/** What the page beside a panel always keeps. */
const PAGE_MIN = 260;

/** A sheet at the right of the page, as wide as the person made it (T8.18). */
export function SidePanel({
  name,
  label,
  min,
  first,
  fill = false,
  children,
}: {
  name: Exclude<PanelName, 'sidebar'>;
  label: string;
  min: number;
  /** Its width until someone changes it, in CSS. */
  first: string;
  /** Takes the place of the page. */
  fill?: boolean;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = usePanelStore((s) => s.widths[name]);
  const setWidth = usePanelStore((s) => s.setWidth);

  return (
    <div
      ref={box}
      className={cn('arrive-right relative flex min-w-0', fill ? 'flex-1' : 'shrink-0')}
      // The window can be smaller now than when the width was chosen.
      style={fill ? undefined : { width: width ?? first, minWidth: min, maxWidth: `calc(100% - ${PAGE_MIN}px)` }}
    >
      {!fill && (
        <ResizeHandle
          label={`Resize: ${label}`}
          side="right"
          min={min}
          max={() => box.current!.parentElement!.clientWidth - PAGE_MIN}
          measure={() => box.current!.offsetWidth}
          onWidth={(w) => setWidth(name, w)}
          className="-left-2"
        />
      )}
      <section aria-label={label} className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
        {children}
      </section>
    </div>
  );
}
