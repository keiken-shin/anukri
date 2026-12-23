import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { MemoryIcon, Undo2 } from '@/components/icons';
import { toast } from 'sonner';
import { cn } from '@/utils';
import { useSavedText } from '@/hooks/useSavedText';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from '@/components/ui/field';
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

const NAMES: Record<string, { title: string; help: string }> = {
  user_facts: { title: 'About you', help: 'Things about you worth keeping. Shared by every chat, in a project or not.' },
  task_state: { title: 'Where the work stands', help: 'What is done and what is next, so the next chat knows.' },
  // Retired: only a note from before is still shown, so it can be moved.
  persona: {
    title: 'How the model behaves (old note)',
    help: 'Still sent to the model. Instructions and personas now do this job: move the text there, then empty this.',
  },
};

type Where = { sessionId: string | null; projectId: string | null };

function BlockField({ block, where, onChange }: { block: Block; where: Where; onChange: (b: Block) => void }) {
  const { title, help } = NAMES[block.label] ?? { title: block.label, help: '' };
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
        <span className={cn('text-xs tabular-nums', over ? 'text-destructive' : 'text-muted-foreground')}>
          {used} / {block.char_cap}
        </span>
      </div>
      <FieldDescription>{help}</FieldDescription>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => change(e.target.value)}
        rows={4}
        spellCheck={false}
        aria-invalid={over || undefined}
        placeholder="Empty. Nothing from this note goes to the model."
        className="resize-y"
      />
      <div className="flex min-h-8 items-center gap-3">
        <SaveState state={state} error={error} />
        {block.history > 0 && (
          <Button variant="link" size="sm" onClick={restore} className="px-0 text-muted-foreground">
            <Undo2 />
            Restore previous version
          </Button>
        )}
      </div>
    </Field>
  );
}

export function MemoryBlocks({ projectId = null }: { projectId?: string | null }) {
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const where: Where = { sessionId: null, projectId };

  useEffect(() => {
    invoke<Block[]>('get_memory_blocks', { sessionId: null, projectId })
      // The retired note shows only while it still holds text.
      .then((all) => setBlocks(all.filter((b) => b.label !== 'persona' || b.content)))
      .catch((e) => setError(String(e)));
  }, [projectId]);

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
    <div className="space-y-6">
      <Alert>
        <MemoryIcon />
        <AlertDescription>
          These notes go into every chat here, and the model can edit them itself. Each one has a size limit, so
          memory can never crowd out the conversation. When one fills up, it is shortened, and the earlier version
          can be restored.
        </AlertDescription>
      </Alert>

      <FieldGroup>
        {blocks.map((b, i) => (
          <div key={b.id} className="contents">
            {i > 0 && <FieldSeparator />}
            <BlockField
              block={b}
              where={where}
              onChange={(next) => setBlocks((all) => all && all.map((x) => (x.id === next.id ? next : x)))}
            />
          </div>
        ))}
      </FieldGroup>
    </div>
  );
}
