import type { ReactNode } from 'react';
import { cn } from '@/utils';

/**
 * The one column every page is set in, chats included (T8.8): the same width
 * and the same left edge, so nothing jumps when you go from page to page.
 */
export const COLUMN = 'mx-auto w-full max-w-3xl px-8 @max-md/chat:px-4';

/** Room for the scroll bar on both sides, so a long page stands where a short one does. */
export const SCROLL = 'overflow-y-auto [scrollbar-gutter:stable_both-edges]';

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('h-full', SCROLL)}>
      <div className={cn(COLUMN, 'pt-10 pb-12', className)}>{children}</div>
    </div>
  );
}

interface PageHeaderProps {
  title: ReactNode;
  /** One word on its state, beside the title. */
  note?: ReactNode;
  /** One or two lines. What the page needs to say goes here, not in a box below. */
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, note, description, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('mb-8', className)}>
      <div className="flex min-h-9 items-center justify-between gap-6">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="page-title min-w-0 truncate">{title}</h1>
          {note && <span className="shrink-0 text-sm text-muted-foreground">{note}</span>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {description && (
        <div className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">{description}</div>
      )}
    </header>
  );
}

/** A part of a page, with its name and its own actions. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {description && <p className="-mt-2 mb-4 max-w-xl text-sm text-muted-foreground">{description}</p>}
      {children}
    </section>
  );
}

/** What stands where a list would be. */
export function Nothing({ children }: { children: ReactNode }) {
  return <p className="border-t py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
