import { useState, useEffect } from 'react';
import { Plus, Paperclip, Globe, PanelRight, FolderTree } from 'lucide-react';
import { useToolStore } from '@/stores/toolStore';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** Tools that have their own row above, so they are not listed twice. */
const SPECIAL_TOOLS = ['web_search'];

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

  // Rust decides which tools exist and which this chat can use, so the menu
  // asks rather than hard-coding a list that could drift from the backend.
  useEffect(() => {
    if (open) void fetchTools(sessionId || null);
  }, [open, sessionId, fetchTools]);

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
              <FolderTree />
              <span className="font-mono text-[13px]">{t.function.name}</span>
            </DropdownMenuCheckboxItem>
          ))}
        {!hasWorkspace && (
          <p className="px-2 py-1.5 text-xs leading-relaxed text-muted-foreground">
            Link a folder in the project to let the model read your files.
          </p>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={selectedTools.includes('canvas')}
          onCheckedChange={() => onToggleTool('canvas')}
          onSelect={keepOpen}
        >
          <PanelRight />
          Artifacts and canvas
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
