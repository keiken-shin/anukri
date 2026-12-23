import type { MouseEvent, ReactElement, ReactNode } from 'react';
import { Check, MoreHorizontal, type Icon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils';

/** The box in front of a row that can be chosen. The row itself is the button. */
export function Tick({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-muted-foreground/50',
        on && 'border-primary bg-primary text-primary-foreground',
      )}
    >
      {on && <Check className="size-3!" />}
    </span>
  );
}

/** The list around the rows: one thin line between them, and none around. */
export function List({ children }: { children: ReactNode }) {
  return <ul data-chats className="divide-y border-t">{children}</ul>;
}

/**
 * One row of a list of things to open: workspaces, chats, drafts (T8.8).
 *
 * The title is the button, stretched over the row, so the row can hold a menu
 * and still be read well by a screen reader.
 */
export function ListRow({
  icon: RowIcon,
  title,
  detail,
  end,
  menu,
  active,
  editing,
  chosen,
  chatId,
  onOpen,
}: {
  icon: Icon;
  title: string;
  detail?: ReactNode;
  /** Short, at the right: when it was last used. */
  end?: ReactNode;
  /** The row's menu, around the three dots it opens from. */
  menu?: (dots: ReactElement) => ReactNode;
  active?: boolean;
  /** Stands in place of the title while the name is changed. */
  editing?: ReactNode;
  /** Set while several are being chosen: whether this one is. */
  chosen?: boolean;
  /** The row is a chat, and can be chosen with others. */
  chatId?: string;
  onOpen: (e: MouseEvent) => void;
}) {
  return (
    <li className="py-0.5">
      {/* Its own box, so the round corners of the highlight do not bend the line. */}
      <div
        className={cn(
          'relative -mx-3 flex min-h-12 items-center gap-3 rounded-md px-3 py-1.5 transition-colors duration-100 hover:bg-accent/60 has-[[aria-expanded=true]]:bg-accent/60',
          (active || chosen) && 'bg-accent',
        )}
      >
      {chosen === undefined ? <RowIcon className="size-[18px] shrink-0 text-muted-foreground" /> : <Tick on={chosen} />}
      <div className="min-w-0 flex-1">
        {editing || (
          <button
            type="button"
            onClick={onOpen}
            data-chat={chatId}
            aria-pressed={chosen}
            className="block w-full cursor-pointer truncate text-left text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {title}
          </button>
        )}
        {detail && !editing && <div className="truncate text-xs text-muted-foreground">{detail}</div>}
      </div>
      {end && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{end}</span>}
      {chosen === undefined && menu?.(
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative z-10 -mr-1.5 shrink-0 text-muted-foreground"
          aria-label={`More for ${title}`}
        >
          <MoreHorizontal />
        </Button>,
      )}
      </div>
    </li>
  );
}
