import { useState, useEffect } from 'react';
import { Plus, Paperclip, Globe, Brain, FolderTree, FileStack } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useToolStore } from '@/stores/toolStore';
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
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** Tools that have their own row above, so they are not listed twice. */
const SPECIAL_TOOLS = ['web_search'];

// Plain names for the tools. The model still sees the real names.
const TOOL_LABEL: Record<string, string> = {
  memory_append: 'Add to memory',
  memory_replace: 'Edit memory',
  list_dir: 'List folders',
  read_file: 'Read files',
  glob_files: 'Find files by name',
  grep_files: 'Search text in files',
};

interface ActionMenuProps {
  sessionId: string;
  onAttach: () => void;
  selectedTools: string[];
  onToggleTool: (toolName: string) => void;
  direction?: 'up' | 'down';
}

// A tool row stays open on click, so several tools can be switched in one go.
const keepOpen = (e: Event) => e.preventDefault();

export function ActionMenu({ sessionId, onAttach, selectedTools, onToggleTool, direction = 'up' }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const { tools, hasWorkspace, fetchTools } = useToolStore();
  const [drafts, setDrafts] = useState<Draft[]>([]);

  // Rust decides which tools exist and which this chat can use, so the menu
  // asks rather than hard-coding a list that could drift from the backend.
  useEffect(() => {
    if (!open) return;
    void fetchTools(sessionId || null);
    invoke<Draft[]>('list_drafts', { projectId: null, kind: null, query: null }).then(setDrafts, () => setDrafts([]));
  }, [open, sessionId, fetchTools]);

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
          aria-label="Add files or tools"
          title="Add files or tools"
        >
          <Plus className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={direction === 'up' ? 'top' : 'bottom'} align="start" className="w-64">
        <DropdownMenuItem onSelect={onAttach}>
          <Paperclip />
          Add files or photos
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={drafts.length === 0}>
            <FileStack />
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
        <DropdownMenuLabel className="text-xs text-muted-foreground">Tools</DropdownMenuLabel>
        {/* Web search needs no project folder, so it always has a row. */}
        <DropdownMenuCheckboxItem
          checked={selectedTools.includes('web_search')}
          onCheckedChange={() => onToggleTool('web_search')}
          onSelect={keepOpen}
        >
          <Globe />
          Web search
        </DropdownMenuCheckboxItem>
        {/* The file tools appear only once the project has a folder. */}
        {tools
          .filter((t) => !SPECIAL_TOOLS.includes(t.function.name))
          .map((t) => (
            <DropdownMenuCheckboxItem
              key={t.function.name}
              checked={selectedTools.includes(t.function.name)}
              onCheckedChange={() => onToggleTool(t.function.name)}
              onSelect={keepOpen}
              title={t.function.description}
            >
              {t.function.name.startsWith('memory_') ? <Brain /> : <FolderTree />}
              {TOOL_LABEL[t.function.name] ?? t.function.name}
            </DropdownMenuCheckboxItem>
          ))}
        {!hasWorkspace && (
          <p className="px-2 py-1.5 text-xs leading-relaxed text-muted-foreground">
            Link a folder in the project to let the model read your files.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
