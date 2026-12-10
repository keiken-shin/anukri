import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Brain, Check, Loader2 } from 'lucide-react';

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
      <div className="flex items-center gap-2 text-sm text-zinc-400 py-6">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading memory...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-2">
        <Brain className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
        <p className="text-sm text-zinc-500 max-w-md">
          These notes go into every chat here, and the model can edit them itself. Each one has a
          size limit, so memory can never crowd out the conversation. When one fills up, it is
          shortened, and the earlier version can be restored.
        </p>
      </div>

      {error && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      {blocks.map((b) => {
        const draft = drafts[b.label] ?? '';
        const used = [...draft].length;
        const over = used > b.char_cap;
        const dirty = draft !== b.content;

        return (
          <div key={b.id} className="border-b border-zinc-100 pb-5 last:border-0">
            <div className="flex items-baseline justify-between mb-1">
              <span className="font-mono text-sm text-zinc-800">{b.label}</span>
              <span className={`text-xs tabular-nums ${over ? 'text-red-600' : 'text-zinc-400'}`}>
                {used} / {b.char_cap}
              </span>
            </div>
            <p className="text-xs text-zinc-500 mb-2">{WHAT_IT_IS_FOR[b.label] ?? ''}</p>

            <textarea
              value={draft}
              onChange={(e) => setDrafts((d) => ({ ...d, [b.label]: e.target.value }))}
              rows={4}
              spellCheck={false}
              placeholder="Empty. Nothing from this block goes into the prompt."
              className={`w-full text-sm rounded-md border px-3 py-2 resize-y bg-white
                placeholder:text-zinc-300 focus:outline-none focus:ring-1
                ${over
                  ? 'border-red-300 focus:ring-red-300'
                  : 'border-zinc-200 focus:ring-emerald-300 focus:border-emerald-300'}`}
            />

            <div className="flex items-center gap-3 mt-2 h-7">
              <button
                onClick={() => save(b.label)}
                disabled={!dirty || over || saving === b.label}
                className="text-xs px-3 py-1.5 rounded-md border border-zinc-200 text-zinc-700
                  hover:bg-zinc-50 disabled:opacity-40 disabled:hover:bg-transparent
                  transition-colors"
              >
                {saving === b.label ? 'Saving...' : 'Save'}
              </button>
              {saved === b.label && (
                <span className="text-xs text-emerald-600 flex items-center gap-1">
                  <Check className="w-3 h-3" /> Saved
                </span>
              )}
              {b.history > 0 && (
                <button
                  onClick={() => restore(b.label)}
                  disabled={saving === b.label}
                  className="text-xs text-zinc-500 hover:text-zinc-800 underline-offset-2 hover:underline
                    disabled:opacity-40 transition-colors"
                >
                  Restore previous version
                </button>
              )}
              {over && <span className="text-xs text-red-600">Too long to save.</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
