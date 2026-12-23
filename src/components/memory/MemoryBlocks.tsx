import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Undo2 } from '@/components/icons';
import { toast } from 'sonner';
import { cn } from '@/utils';
import { useSavedText } from '@/hooks/useSavedText';
import { useRunStore } from '@/stores/runStore';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { SaveState } from './SaveState';

/**
 * The memory blocks, shown and editable.
 *
 * A block is a small, fixed slot of text that is always in the prompt. The
 * agent writes to it with `memory_append` and `memory_replace`, and the person
 * can correct it here. The character cap is deliberate and applies to both:
 * memory with no ceiling would grow until it filled the context window.
 */
export interface Block {
  id: string;
  scope: string;
  label: string;
  content: string;
  char_cap: number;
  updated_at: string;
  /** Earlier versions that can be restored, kept when a block is shortened or edited by the model. */
  history: number;
}

type Where = { sessionId: string | null; projectId: string | null };
type Name = { title: string; help: string };

function nameOf(label: string, where: Where, isolated: boolean): Name {
  switch (label) {
    case 'user_facts':
      return {
        title: 'About you',
        help: !where.projectId
          ? 'Your work, your tools, and how you like your answers. Every chat sees this, but not the ones in isolated workspaces.'
          : isolated
            ? 'Only the chats in this workspace see this.'
            : 'The same note as on the Memory page. Every chat sees it.',
      };
    case 'task_state':
      return {
        title: 'About the work',
        help: where.projectId
          ? 'What was decided, what is done and what is next.'
          : 'For chats outside a workspace. A workspace has its own.',
      };
    // Retired: only a note from before is still shown, so it can be moved.
    case 'persona':
      return {
        title: 'How the model behaves (old note)',
        help: 'Still sent to the model. Instructions and personas now do this job: move the text there, then empty this.',
      };
    default:
      return { title: label, help: '' };
  }
}

function BlockField({
  block,
  where,
  isolated,
  onChange,
}: {
  block: Block;
  where: Where;
  isolated: boolean;
  onChange: (b: Block) => void;
}) {
  const { title, help } = nameOf(block.label, where, isolated);
  const id = `memory-${block.label}`;
  const { value, change, state, error } = useSavedText(`memory:${block.id}`, block.content, async (content) => {
    if ([...content].length > block.char_cap) throw new Error('it is too long. Make it shorter.');
    onChange(await invoke<Block>('set_memory_block', { ...where, label: block.label, content }));
  });
  const used = [...value].length;
  const over = used > block.char_cap;

  const restore = async () => {
    try {
      onChange(await invoke<Block>('undo_memory_block', { ...where, label: block.label }));
    } catch (e) {
      toast.error('Could not restore the note', { description: String(e) });
    }
  };

  return (
    <Field data-invalid={over || undefined}>
      <div className="flex items-baseline justify-between">
        <FieldLabel htmlFor={id}>{title}</FieldLabel>
        {/* A count matters only when the note is nearly full. */}
        {used > block.char_cap * 0.8 && (
          <span className={cn('text-xs tabular-nums', over ? 'text-destructive' : 'text-muted-foreground')}>
            {used} / {block.char_cap}
          </span>
        )}
      </div>
      <FieldDescription>{help}</FieldDescription>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => change(e.target.value)}
        rows={4}
        spellCheck={false}
        aria-invalid={over || undefined}
        placeholder="Nothing yet"
        className="resize-y"
      />
      {(block.history > 0 || error || state !== 'idle') && (
        <div className="flex min-h-7 items-center gap-3">
          <SaveState state={state} error={error} />
          {block.history > 0 && (
            <Button variant="ghost" size="sm" onClick={restore} className="-mr-2 ml-auto h-7 px-2 text-xs text-muted-foreground">
              <Undo2 />
              Restore the version before
            </Button>
          )}
        </div>
      )}
    </Field>
  );
}

export function MemoryBlocks({ projectId = null, isolated = false }: { projectId?: string | null; isolated?: boolean }) {
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const where: Where = { sessionId: null, projectId };

  // The app can add a note while this is open.
  const learned = useRunStore((s) => s.learned);
  useEffect(() => {
    invoke<Block[]>('get_memory_blocks', { sessionId: null, projectId })
      // The retired note shows only while it still holds text.
      .then((all) => setBlocks(all.filter((b) => b.label !== 'persona' || b.content)))
      .catch((e) => setError(String(e)));
  }, [projectId, learned]);

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!blocks) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Spinner />
        Loading memory
      </div>
    );
  }

  return (
    <FieldGroup className="gap-7">
      {blocks.map((b) => (
        <BlockField
          key={b.id}
          block={b}
          where={where}
          isolated={isolated}
          onChange={(next) => setBlocks((all) => all && all.map((x) => (x.id === next.id ? next : x)))}
        />
      ))}
    </FieldGroup>
  );
}
