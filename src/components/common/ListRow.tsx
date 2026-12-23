import type { ReactNode } from 'react';
import { MoreHorizontal, type Icon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/utils';

/** The list around the rows: one thin line between them, and none around. */
export function List({ children }: { children: ReactNode }) {
  return <ul className="divide-y border-t">{children}</ul>;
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
  onOpen,
}: {
  icon: Icon;
  title: string;
  detail?: ReactNode;
  /** Short, at the right: when it was last used. */
  end?: ReactNode;
  /** The items of the row's menu. */
  menu?: ReactNode;
  active?: boolean;
  onOpen: () => void;
}) {
  return (
    <li className="py-0.5">
      {/* Its own box, so the round corners of the highlight do not bend the line. */}
      <div
        className={cn(
          'relative -mx-3 flex min-h-12 items-center gap-3 rounded-md px-3 py-1.5 transition-colors duration-100 hover:bg-accent/60',
          active && 'bg-accent',
        )}
      >
      <RowIcon className="size-[18px] shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpen}
          className="block w-full cursor-pointer truncate text-left text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {title}
        </button>
        {detail && <div className="truncate text-xs text-muted-foreground">{detail}</div>}
      </div>
      {end && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{end}</span>}
      {menu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="relative z-10 -mr-1.5 shrink-0 text-muted-foreground"
              aria-label={`More for ${title}`}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      </div>
    </li>
  );
}
