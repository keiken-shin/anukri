import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Brain, Check, Undo2 } from 'lucide-react';
import { cn } from '@/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from '@/components/ui/field';

/**
 * The three memory blocks, shown and editable.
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

const WHAT_IT_IS_FOR: Record<string, string> = {
  persona: 'How the model should behave here.',
  user_facts: 'Things about you worth keeping. Shared by every chat, in a project or not.',
  task_state: 'Where the work stands, so the next chat knows.',
};

export function MemoryBlocks({
  sessionId,
  projectId,
}: {
  sessionId?: string | null;
  /** Given on a project screen, where there is no chat to ask. */
  projectId?: string | null;
}) {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const rows = await invoke<Block[]>('get_memory_blocks', {
        sessionId: sessionId ?? null,
        projectId: projectId ?? null,
      });
      setBlocks(rows);
      setDrafts(Object.fromEntries(rows.map((b) => [b.label, b.content])));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [sessionId, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (label: string) => {
    setSaving(label);
    setError(null);
    try {
      const updated = await invoke<Block>('set_memory_block', {
        sessionId: sessionId ?? null,
        projectId: projectId ?? null,
        label,
        content: drafts[label] ?? '',
      });
      setBlocks((bs) => bs.map((b) => (b.label === label ? updated : b)));
      setSaved(label);
      setTimeout(() => setSaved((s) => (s === label ? null : s)), 1600);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  };

  const restore = async (label: string) => {
    setSaving(label);
    setError(null);
    try {
      const updated = await invoke<Block>('undo_memory_block', {
        sessionId: sessionId ?? null,
        projectId: projectId ?? null,
        label,
      });
      setBlocks((bs) => bs.map((b) => (b.label === label ? updated : b)));
      setDrafts((d) => ({ ...d, [label]: updated.content }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  };

  if (loading) {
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
        <Brain />
        <AlertDescription>
          These notes go into every chat here, and the model can edit them itself. Each one has a size limit, so
          memory can never crowd out the conversation. When one fills up, it is shortened, and the earlier version
          can be restored.
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <FieldGroup>
        {blocks.map((b, i) => {
          const draft = drafts[b.label] ?? '';
          const used = [...draft].length;
          const over = used > b.char_cap;
          const dirty = draft !== b.content;
          const id = `memory-${b.label}`;

          return (
            <div key={b.id} className="contents">
              {i > 0 && <FieldSeparator />}
              <Field data-invalid={over || undefined}>
                <div className="flex items-baseline justify-between">
                  <FieldLabel htmlFor={id} className="font-mono">
                    {b.label}
                  </FieldLabel>
                  <span className={cn('text-xs tabular-nums', over ? 'text-destructive' : 'text-muted-foreground')}>
                    {used} / {b.char_cap}
                  </span>
                </div>
                <FieldDescription>{WHAT_IT_IS_FOR[b.label] ?? ''}</FieldDescription>
                <Textarea
                  id={id}
                  value={draft}
                  onChange={(e) => setDrafts((d) => ({ ...d, [b.label]: e.target.value }))}
                  rows={4}
                  spellCheck={false}
                  aria-invalid={over || undefined}
                  placeholder="Empty. Nothing from this note goes into the prompt."
                  className="resize-y"
                />
                <div className="flex h-8 items-center gap-3">
                  <Button variant="outline" size="sm" onClick={() => save(b.label)} disabled={!dirty || over || saving === b.label}>
                    {saving === b.label && <Spinner />}
                    Save
                  </Button>
                  {saved === b.label && (
                    <span className="flex items-center gap-1 text-xs text-success">
                      <Check className="size-3" /> Saved
                    </span>
                  )}
                  {b.history > 0 && (
                    <Button variant="link" size="sm" onClick={() => restore(b.label)} disabled={saving === b.label} className="px-0 text-muted-foreground">
                      <Undo2 />
                      Restore previous version
                    </Button>
                  )}
                  {over && <FieldError>Too long to save.</FieldError>}
                </div>
              </Field>
            </div>
          );
        })}
      </FieldGroup>
    </div>
  );
}