import { useState, useEffect } from 'react';
import { Plus, Paperclip, Globe, DraftsIcon } from '@/components/icons';
import { invoke } from '@tauri-apps/api/core';
import { useUiStore } from '@/stores/uiStore';
import type { Draft } from '@/stores/draftStore';
import { kindOf } from '@/components/drafts/kinds';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface ActionMenuProps {
  sessionId: string;
  onAttach: () => void;
  webSearch: boolean;
  onWebSearch: (on: boolean) => void;
  direction?: 'up' | 'down';
}

export function ActionMenu({ sessionId, onAttach, webSearch, onWebSearch, direction = 'up' }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);

  useEffect(() => {
    if (!open) return;
    invoke<Draft[]>('list_drafts', { projectId: null, kind: null, query: null }).then(setDrafts, () => setDrafts([]));
  }, [open]);

  // A draft from the library, brought into this chat: it opens beside the
  // chat, and the model is shown it from the next message on.
  const addDraft = async (id: string) => {
    setOpen(false);
    if (sessionId) await invoke('link_draft', { sessionId, draftId: id }).catch(() => {});
    useUiStore.getState().openDraft({ id });
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="rounded-full text-muted-foreground"
          aria-label="Add files or use the web"
          title="Add files or use the web"
        >
          <Plus className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={direction === 'up' ? 'top' : 'bottom'} align="start" className="w-64">
        <DropdownMenuItem onSelect={onAttach}>
          <Paperclip />
          Add files, photos or videos
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={drafts.length === 0}>
            <DraftsIcon />
            Add a draft
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-72 p-0">
            <Command>
              <CommandInput placeholder="Find a draft..." />
              <CommandList className="max-h-72">
                <CommandEmpty>No draft has that title.</CommandEmpty>
                {drafts.map((d) => {
                  const Icon = kindOf(d.kind).icon;
                  return (
                    <CommandItem key={d.id} value={`${d.title} ${d.id}`} onSelect={() => addDraft(d.id)}>
                      <Icon />
                      <span className="truncate">{d.title}</span>
                    </CommandItem>
                  );
                })}
              </CommandList>
            </Command>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={webSearch} onCheckedChange={onWebSearch}>
          <Globe />
          Use the web
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
