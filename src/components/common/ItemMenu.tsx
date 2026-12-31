import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';

/** Run this once the menu is gone, and leave the cursor where it puts it. */
export type Later = (run: () => void) => () => void;

/**
 * The menu behind the three dots of a chat, a workspace or a draft (T8.10).
 *
 * It opens under its button and lines up with the button's right edge, in every
 * place the same. A right-click anywhere on the row opens it at the pointer.
 */
export function ItemMenu({
  trigger,
  align = 'end',
  children,
}: {
  trigger: ReactElement;
  align?: 'start' | 'end';
  children: (later: Later) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  /** Where the pointer is, seen from the button. None: the button itself was pressed. */
  const [from, setFrom] = useState<{ sideOffset: number; alignOffset: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const next = useRef<(() => void) | null>(null);

  useEffect(() => {
    const row = button.current?.closest('li');
    if (!row) return;
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      // A chat is inside its workspace's row: only the inner one opens.
      e.stopPropagation();
      const dots = button.current!.getBoundingClientRect();
      setFrom({ sideOffset: e.clientY - dots.bottom + 2, alignOffset: e.clientX - dots.left });
      setOpen(true);
    };
    row.addEventListener('contextmenu', onContextMenu);
    return () => row.removeEventListener('contextmenu', onContextMenu);
  }, []);

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        if (o) setFrom(undefined);
        setOpen(o);
      }}
    >
      <DropdownMenuTrigger asChild ref={button}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align={from ? 'start' : align}
        {...from}
        collisionPadding={8}
        className="w-52"
        // A closing menu gives the cursor back to its button, and would take it
        // from the field that the chosen item opens.
        onCloseAutoFocus={(e) => {
          const run = next.current;
          next.current = null;
          if (!run) return;
          e.preventDefault();
          run();
        }}
      >
        {children((run) => () => (next.current = run))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A name, being changed in its place. Enter or a click elsewhere saves it, Escape does not. */
export function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    const text = name?.trim();
    onDone(text && text !== initial ? text : null);
  };
  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(value);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(value)}
      onFocus={(e) => e.target.select()}
      autoFocus
      aria-label="New name"
      className="h-8 bg-card px-2"
    />
  );
}
