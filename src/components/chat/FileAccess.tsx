import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, FolderPen, FolderSearch } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** The tools "Can edit" switches on, as Rust names them (`tools::edit::NAMES`). */
export const EDIT_TOOLS = ['edit_file', 'write_file', 'run_command'];

/**
 * T9.36. What the model may do with the workspace's folder, always on screen.
 *
 * It used to be seven switches in a menu, all off, forgotten at every restart.
 * Reading needs no switch: it is why the folder was linked. Changing files is
 * the one real choice, so it is the only one asked.
 */
export function FileAccess({
  sessionId,
  projectId,
  canEdit,
  onChange,
  direction,
}: {
  sessionId: string;
  projectId?: string;
  canEdit: boolean;
  onChange: (canEdit: boolean) => void;
  direction: 'up' | 'down';
}) {
  const [blocked, setBlocked] = useState<string | null>(null);

  const ask = async (open: boolean) => {
    if (!open) return;
    const r = await invoke<{ can_edit: boolean; edit_blocked_reason: string | null }>('list_tools', {
      sessionId: sessionId || null,
      projectId: projectId ?? null,
    }).catch(() => null);
    setBlocked(r && !r.can_edit ? (r.edit_blocked_reason ?? "The workspace's folder was not found.") : null);
  };

  const Icon = canEdit ? FolderPen : FolderSearch;
  const label = canEdit ? 'Can edit' : 'Read only';
  return (
    <DropdownMenu onOpenChange={ask}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs font-normal text-muted-foreground"
          aria-label={`Workspace files: ${label}`}
          title="What the model may do with the files in the folder"
        >
          <Icon className="size-3.5" />
          <span className="@max-md:hidden">{label}</span>
          <ChevronDown className="size-3 @max-md:hidden" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={direction === 'up' ? 'top' : 'bottom'} align="start" className="w-80">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Workspace files</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={canEdit ? 'edit' : 'read'} onValueChange={(v) => onChange(v === 'edit')}>
          <DropdownMenuRadioItem value="read" className="items-start py-2">
            <span className="flex flex-col">
              <span className="font-medium">Read only</span>
              <span className="text-xs text-muted-foreground">The model can read and search the files.</span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="edit" disabled={!!blocked} className="items-start py-2">
            <span className="flex flex-col">
              <span className="font-medium">Can edit</span>
              <span className="text-xs text-muted-foreground">
                {blocked ?? 'It works on a copy. You read the changes and choose whether to apply them.'}
              </span>
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
