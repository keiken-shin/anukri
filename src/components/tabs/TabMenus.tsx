import { useRef, useState, type KeyboardEvent } from 'react';
import { DraftsIcon, FileText, Folder, GraphIcon, ListPlus, Maximize2, Minimize2, OwnWindowIcon, Paperclip, PlaceBottom, PlaceLeft, PlaceRight, PlaceTop, Plus, Search, type Icon } from '@/components/icons';
import { fileName, FILE_ICON } from '@/components/chat/FileCard';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { OWN } from '@/services/ownWindow';
import { useThings } from '@/services/things';
import { useComposerStore } from '@/stores/composerStore';
import { PLACES, usePanelStore, type Side } from '@/stores/panelStore';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { DOCS_SHOWN, openDoc } from './parts';

export const MOD = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';
const ITEM = 'h-8.5 gap-2.75 rounded-lg px-2.5 [&_svg:not([class*=size-])]:size-[17px]';
export const MENU = 'rounded-[13px] p-1.5';

/** "+": everything of this chat that can be opened. */
export function OpenMenu() {
  const { chat, docs, findings, drafts, files, incognito } = useThings();
  const { openTab, openDraft, openFile } = useUiStore.getState();
  const some = docs.length > DOCS_SHOWN ? docs.slice(0, 3) : docs;
  const made = drafts.length + files.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Open something" title="Open something" className="size-7 shrink-0 rounded-lg text-muted-foreground aria-expanded:bg-accent aria-expanded:text-foreground">
          <Plus />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className={cn(MENU, 'w-72')}>
        <DropdownMenuItem className={ITEM} onSelect={() => openTab('notes')}>
          <ListPlus />
          Work notes
          {findings.length > 0 && <span className="text-muted-foreground tabular-nums">{findings.length}</span>}
          <DropdownMenuShortcut>{MOD} Shift N</DropdownMenuShortcut>
        </DropdownMenuItem>
        {!incognito && (
          <DropdownMenuItem className={ITEM} onSelect={() => openTab('graph')}>
            <GraphIcon />
            Graph
            <DropdownMenuShortcut>{MOD} Shift G</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        {made + docs.length > 0 && <DropdownMenuSeparator className="mx-2.5 my-1.5" />}
        {drafts.slice(0, 5).map((d) => (
          <DropdownMenuItem key={d.id} className={ITEM} onSelect={() => openDraft({ id: d.id })}>
            <DraftsIcon />
            <span className="truncate">{d.title}</span>
          </DropdownMenuItem>
        ))}
        {files.slice(0, 5).map((f, i) => {
          const Sign = FILE_ICON[f.format];
          return (
            <DropdownMenuItem key={`${f.id}-${i}`} className={ITEM} onSelect={() => openFile({ id: f.id, name: fileName(f), made: f })}>
              <Sign />
              <span className="truncate">{fileName(f)}</span>
            </DropdownMenuItem>
          );
        })}
        {some.map((d) => (
          <DropdownMenuItem key={d.objectId ?? d.name} className={ITEM} disabled={!d.objectId && d.unit !== 'link'} onSelect={() => openDoc(d)}>
            <FileText />
            <span className="truncate">{d.name}</span>
          </DropdownMenuItem>
        ))}
        {some.length < docs.length && (
          <DropdownMenuItem className={ITEM} onSelect={() => openTab('docs')}>
            <Folder />
            All {docs.length} documents
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator className="mx-2.5 my-1.5" />
        <DropdownMenuItem className={ITEM} onSelect={() => openTab('new')}>
          <Search />
          {chat ? 'Search this chat' : 'Search your drafts'}
          <DropdownMenuShortcut>{MOD} T</DropdownMenuShortcut>
        </DropdownMenuItem>
        {/* The message box is in the other window. */}
        {!OWN && (
          <DropdownMenuItem className={ITEM} onSelect={() => useComposerStore.setState({ ask: { attach: true } })}>
            <Paperclip />
            Add a file
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const PLACE_ICON: Record<Side, Icon> = { left: PlaceLeft, right: PlaceRight, top: PlaceTop, bottom: PlaceBottom };

/**
 * A click makes the tabs larger. Where they stand is in a menu that opens when
 * the mouse rests on the button, as on the maximize button of Windows 11. A
 * right-click and the arrow down open it too.
 */
export function PlaceMenu() {
  const wide = useUiStore((s) => s.wide);
  const at = usePanelStore((s) => s.at);
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { toggleWide, putTabs, toOwnWindow } = useUiStore.getState();

  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  const move = (e: KeyboardEvent) => {
    const all = [...(list.current?.querySelectorAll('button') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (by) {
      e.preventDefault();
      all[(i + by + all.length) % all.length]?.focus();
    } else if (e.key === 'Escape') {
      // The menu only, not what is under it.
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  };
  const openByKey = () => {
    setOpen(true);
    requestAnimationFrame(() => list.current?.querySelector('button')?.focus());
  };

  const line = 'flex h-8.5 w-full cursor-pointer items-center gap-2.75 rounded-lg px-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-[17px] [&_svg]:text-muted-foreground';
  const label = OWN ? 'Put back in the main window' : wide ? 'Make small again' : 'Expand';
  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={220} closeDelay={260}>
      <HoverCardTrigger asChild>
        <Button
          ref={button}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={pick(OWN ? () => putTabs(at) : toggleWide)}
          onFocus={(e) => e.preventDefault()}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            openByKey();
          }}
          className="size-7 shrink-0 rounded-lg text-muted-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
        >
          {OWN || wide ? <Minimize2 /> : <Maximize2 />}
        </Button>
      </HoverCardTrigger>
      <HoverCardContent align="end" sideOffset={6} collisionPadding={8} className={cn(MENU, 'w-60 shadow-lg')}>
        <div ref={list} role="menu" aria-label="Where the tabs stand" onKeyDown={move}>
          <p className="px-2.5 pt-1 pb-1.75 text-xs text-muted-foreground">{OWN ? 'Put back' : 'Move to'}</p>
          <div className="flex gap-1 px-1.5 pb-0.5">
            {(Object.keys(PLACES) as Side[]).map((k) => {
              const Sign = PLACE_ICON[k];
              const on = !OWN && at === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  aria-label={PLACES[k]}
                  title={PLACES[k]}
                  onClick={pick(() => putTabs(k))}
                  className={cn('grid h-8.5 w-10 cursor-pointer place-items-center rounded-lg outline-none hover:bg-accent focus-visible:bg-accent', on && 'bg-primary/14 text-primary hover:bg-primary/20')}
                >
                  <Sign className="size-5" />
                </button>
              );
            })}
          </div>
          {!OWN && (
            <>
              <hr className="mx-2.5 my-1.5" />
              <button type="button" role="menuitem" className={line} onClick={pick(toggleWide)}>
                {wide ? <Minimize2 /> : <Maximize2 />}
                {wide ? 'Make small again' : 'Expand'}
                <span className="ml-auto text-xs text-muted-foreground">{MOD} Shift \</span>
              </button>
              <hr className="mx-2.5 my-1.5" />
              <button type="button" role="menuitem" className={line} onClick={pick(toOwnWindow)}>
                <OwnWindowIcon />
                Move to new window
              </button>
            </>
          )}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
