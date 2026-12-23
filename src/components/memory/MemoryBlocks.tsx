import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Undo2 } from '@/components/icons';
import { toast } from 'sonner';
import { useRunStore } from '@/stores/runStore';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { linesOf, withLine } from './lines';
import { NoteList, type Origin } from './NoteList';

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
type Name = { title: string; help: string; example?: string };

function nameOf(label: string, where: Where, isolated: boolean): Name {
  switch (label) {
    case 'user_facts':
      return {
        title: 'About you',
        help: !where.projectId
          ? 'Who you are, what you work with, and how you like your answers. Anukri keeps this in mind in every chat, except in isolated workspaces.'
          : isolated
            ? 'This stays in this workspace. No other chat sees it.'
            : 'The same note as on your Notes page. Change it here, and it changes there too.',
        example: 'For example: I design gearboxes, I think in metric, and I like short answers.',
      };
    case 'task_state':
      return {
        title: where.projectId ? 'About this workspace' : 'Everything else',
        help: where.projectId
          ? 'Where things stand: what you decided, what is done, and what comes next.'
          : 'What to keep in mind for your chats outside a workspace.',
        example: where.projectId
          ? 'For example: We chose the steel housing. Next is the cost estimate.'
          : 'For example: I am planning a trip to Kyoto in April.',
      };
    // Retired: only a note from before is still shown, so it can be moved.
    case 'persona':
      return {
        title: 'How Anukri behaves (old note)',
        help: 'Anukri still reads this. Instructions and personas do this job now: move the text there, then empty this.',
      };
    default:
      return { title: label, help: '' };
  }
}

function BlockField({
  block,
  where,
  isolated,
  origins,
  onChange,
}: {
  block: Block;
  where: Where;
  isolated: boolean;
  origins: Origin[];
  onChange: (b: Block) => void;
}) {
  const { title, help, example } = nameOf(block.label, where, isolated);
  const used = [...block.content].length;
  const now = useRef(block.content);
  now.current = block.content;

  const save = async (content: string) => {
    try {
      onChange(await invoke<Block>('set_memory_block', { ...where, label: block.label, content }));
    } catch (e) {
      toast.error('Could not save the note', { description: String(e) });
    }
  };
  const restore = async () => {
    try {
      onChange(await invoke<Block>('undo_memory_block', { ...where, label: block.label }));
    } catch (e) {
      toast.error('Could not restore the note', { description: String(e) });
    }
  };
  // Taking a note out is one click, so putting it back is one too.
  const change = async (content: string) => {
    const before = block.content;
    await save(content);
    if (linesOf(content).length < linesOf(before).length)
      toast('Note deleted', { action: { label: 'Undo', onClick: () => void save(now.current === content ? before : withLine(now.current, null, before)) } });
  };

  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-medium">{title}</h2>
        {/* A count matters only when there is little room left. */}
        {used > block.char_cap * 0.8 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {used} / {block.char_cap}
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{help}</p>
      <NoteList content={block.content} cap={block.char_cap} origins={origins} example={example} onSave={(c) => void change(c)} />
      {block.history > 0 && (
        <Button variant="ghost" size="sm" onClick={restore} className="-mr-2 h-7 self-end px-2 text-xs text-muted-foreground">
          <Undo2 />
          Restore the version before
        </Button>
      )}
    </section>
  );
}

export function MemoryBlocks({ projectId = null, isolated = false }: { projectId?: string | null; isolated?: boolean }) {
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [origins, setOrigins] = useState<Origin[]>([]);
  const [error, setError] = useState<string | null>(null);
  const where: Where = { sessionId: null, projectId };

  // The app can add a note while this is open.
  const learned = useRunStore((s) => s.learned);
  useEffect(() => {
    invoke<Block[]>('get_memory_blocks', { sessionId: null, projectId })
      // The retired note shows only while it still holds text.
      .then((all) => setBlocks(all.filter((b) => b.label !== 'persona' || b.content)))
      .catch((e) => setError(String(e)));
    invoke<Origin[]>('note_origins').then(setOrigins, (e) => console.error('Could not read where the notes are from:', e));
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
        Loading your notes
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {blocks.map((b) => (
        <BlockField
          key={b.id}
          block={b}
          where={where}
          isolated={isolated}
          origins={origins}
          onChange={(next) => setBlocks((all) => all && all.map((x) => (x.id === next.id ? next : x)))}
        />
      ))}
    </div>
  );
}
