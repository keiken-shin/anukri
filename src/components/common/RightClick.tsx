import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { IncognitoIcon, MessageSquare, PanelIcon, Search, WorkspaceIcon } from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { INCOGNITO, useComposerStore } from '@/stores/composerStore';
import { useUiStore } from '@/stores/uiStore';

type Field = HTMLInputElement | HTMLTextAreaElement;

interface Place {
  x: number;
  y: number;
  /** The text field under the pointer. */
  field?: Field;
  /** The words that are marked. */
  picked: string;
  sidebar: boolean;
}

const MOD = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

/** Paste as the keyboard does it: the field may take a picture or a long text as a file. */
async function paste(field: Field) {
  const data = new DataTransfer();
  for (const item of await navigator.clipboard.read()) {
    for (const type of item.types) {
      const blob = await item.getType(type);
      if (type === 'text/plain') data.setData(type, await blob.text());
      else if (type.startsWith('image/')) data.items.add(new File([blob], 'picture.png', { type }));
    }
  }
  const text = data.getData('text/plain');
  if (field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) && text) {
    document.execCommand('insertText', false, text);
  }
}

/**
 * The right-click menu of everything that has no menu of its own (T11.47).
 *
 * The web view's own menu, with "Reload" and "Print", never shows. So a text
 * field gets Cut, Copy and Paste here, marked words get Copy, and the side bar
 * gets the things to start from. Rows have theirs in `ItemMenu`.
 */
export function RightClick() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place>();
  const next = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      const on = e.target as Element;
      const field = on.closest<Field>('textarea, input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=file])') ?? undefined;
      const picked = getSelection()?.toString() ?? '';
      const sidebar = !!on.closest('[data-slot=sidebar-container]');
      if (field?.disabled || (!field && !picked.trim() && !sidebar)) return;
      setPlace({ x: e.clientX, y: e.clientY, field, picked: field?.type === 'password' ? '' : picked, sidebar });
      setOpen(true);
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, []);

  /** Once the menu is gone and the cursor is back in the field. */
  const later = (run: () => void) => () => (next.current = run);
  const failed = (e: unknown) => toast.error('Could not use the clipboard', { description: String(e) });
  const copy = () => navigator.clipboard.writeText(place!.picked).catch(failed);
  const locked = !!place?.field?.readOnly;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: place?.x, top: place?.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={2}
        collisionPadding={8}
        aria-label="Right-click menu"
        className="w-52"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          place?.field?.focus();
          next.current?.();
          next.current = null;
        }}
      >
        {place?.field ? (
          <>
            <DropdownMenuItem
              disabled={!place.picked || locked}
              onSelect={later(() => void copy().then(() => document.execCommand('delete')))}
            >
              Cut
              <DropdownMenuShortcut>{MOD} X</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!place.picked} onSelect={() => void copy()}>
              Copy
              <DropdownMenuShortcut>{MOD} C</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={locked} onSelect={later(() => void paste(place.field!).catch(failed))}>
              Paste
              <DropdownMenuShortcut>{MOD} V</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!place.field.value} onSelect={later(() => place.field!.select())}>
              Select all
              <DropdownMenuShortcut>{MOD} A</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        ) : place?.picked.trim() && !place.sidebar ? (
          <DropdownMenuItem onSelect={() => void copy()}>
            Copy
            <DropdownMenuShortcut>{MOD} C</DropdownMenuShortcut>
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem
              onSelect={later(() => {
                navigate('/chat');
                useComposerStore.getState().focus();
              })}
            >
              <MessageSquare />
              New chat
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={later(() => navigate(`/chat/${INCOGNITO}`))}>
              <IncognitoIcon />
              Incognito chat
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={later(() => navigate('/workspaces', { state: { create: true } }))}>
              <WorkspaceIcon />
              New workspace
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={later(() => useUiStore.getState().openSearch())}>
              <Search />
              Search
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useUiStore.getState().toggleSidebar()}>
              <PanelIcon side="left" />
              {useUiStore.getState().sidebarCollapsed ? 'Show the side bar' : 'Hide the side bar'}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
