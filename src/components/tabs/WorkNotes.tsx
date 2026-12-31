import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Download, FileText, ListPlus, X } from '@/components/icons';
import { parseSources, withSourceList, type Source } from '@/components/chat/Citations';
import { saveTextAs } from '@/components/chat/SaveAnswerMenu';
import { Button } from '@/components/ui/button';
import { useThings } from '@/services/things';
import { readWorkAgain } from '@/services/ownWindow';
import { workAsMarkdown, type Work } from '@/services/work';
import type { Message } from '@/types';
import type { Finding } from '@/utils/docs';
import { cn } from '@/utils';
import { openFinding, TabBar, TabEmpty } from './parts';

/** With every source the chat has: the notes point to them by number. */
async function save(chat: string, title: string) {
  try {
    const [work, messages] = await Promise.all([invoke<Work>('get_work', { sessionId: chat }), invoke<Message[]>('get_messages', { sessionId: chat })]);
    const byNumber = new Map(messages.flatMap((m) => parseSources(m.sources) ?? []).map((x) => [x.n, x]));
    const sources: Source[] = [...byNumber.values()].sort((a, b) => a.n - b.n);
    await saveTextAs(withSourceList(workAsMarkdown(work, title), sources), `Work notes ${title}`, 'md');
  } catch (e) {
    toast.error('Could not save the work notes', { description: String(e) });
  }
}

function Note({ finding: f, fresh, paged, onChange }: { finding: Finding; fresh: boolean; paged: boolean; onChange: (command: string, args: Record<string, string>) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const now = text?.trim();
    setText(null);
    if (now && now !== f.said) onChange('set_work_note', { id: f.id, text: f.place + now + f.marks });
  };
  const words = 'min-w-0 flex-1 rounded-sm text-sm leading-normal break-words whitespace-pre-line text-pretty';
  return (
    <li className={cn('group/note flex items-start gap-1.5 rounded-lg py-1.5 pr-1.5 pl-2.5 transition-colors duration-1000 focus-within:bg-accent/60 hover:bg-accent/60 hover:duration-150', fresh && 'starting:bg-primary/12')}>
      {paged && (
        <button
          type="button"
          onClick={() => openFinding(f)}
          title="Show the page"
          className="w-12.5 shrink-0 cursor-pointer rounded-sm text-left text-xs leading-[21px] text-muted-foreground tabular-nums underline-offset-3 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {f.place.match(/(p\.|part) \d+/)?.[0]}
        </button>
      )}
      {text !== null ? (
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') setText(null);
          }}
          aria-label="Change this note"
          className={cn(words, 'field-sizing-content resize-none outline-none')}
        />
      ) : (
        <button type="button" onClick={() => setText(f.said)} title="Click to change" className={cn(words, 'cursor-text text-left outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
          {f.said}
          {f.byYou && <span className="text-xs text-muted-foreground"> (changed by you)</span>}
        </button>
      )}
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={() => onChange('delete_work_note', { id: f.id })}
        className="-my-0.5 shrink-0 text-muted-foreground opacity-0 group-hover/note:opacity-100 focus-visible:opacity-100"
        title="Delete this note"
        aria-label={`Delete the note "${f.text}"`}
      >
        <X />
      </Button>
    </li>
  );
}

/**
 * The work notes of this chat (T11.32, T11.49).
 *
 * The model works from these once the pages themselves are gone, so a person
 * can see what it goes by, and put a line right before the next step.
 */
export function WorkNotes() {
  const { chat, title, findings, docs, incognito } = useThings();
  // Those that come in while the person looks light up for a moment.
  const seen = useRef<Set<string> | null>(null);
  const before = seen.current;
  useEffect(() => {
    seen.current = new Set(findings.map((f) => f.id));
  }, [findings]);

  if (!chat || findings.length === 0) return <TabEmpty>No work notes yet. In long work, Anukri writes down here what it finds.</TabEmpty>;

  const change = async (command: string, args: Record<string, string>) => {
    try {
      await invoke(command, args);
      await readWorkAgain(chat);
    } catch (e) {
      toast.error('Could not change the work notes', { description: String(e) });
    }
  };

  const names = [...new Set(findings.map((f) => f.doc ?? ''))].sort((a, b) => Number(!a) - Number(!b));
  return (
    <>
      <TabBar>
        <span className="min-w-0 truncate tabular-nums">
          {findings.length === 1 ? '1 finding' : `${findings.length} findings`}
          <span className="@max-md/bar:hidden">. Change a line, and Anukri uses it from the next step.</span>
        </span>
        <Button variant="outline" size="sm" className="ml-auto h-7.5 rounded-lg bg-card" onClick={() => void save(chat, incognito ? 'Incognito chat' : title)} title="Save as Markdown">
          <Download />
          Save
        </Button>
      </TabBar>
      <div data-scroll className="min-h-0 flex-1 overflow-y-auto px-2 pb-5">
        {names.map((name) => {
          const doc = docs.find((d) => d.name === name);
          const Sign = name ? FileText : ListPlus;
          return (
            <section key={name}>
              <h3 className="sticky top-0 z-1 flex items-center gap-2.25 bg-card px-2.5 pt-4 pb-2 text-[13px] font-medium">
                <Sign className="size-4 shrink-0" />
                <span className="min-w-0 truncate">{name || 'Not from one page'}</span>
                {doc && doc.read.length > 0 && (
                  <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                    {doc.whole ? `all ${doc.unit}s read` : `${doc.read.length} of ${doc.total} ${doc.unit}s read`}
                  </span>
                )}
              </h3>
              <ul>
                {findings
                  .filter((f) => (f.doc ?? '') === name)
                  .sort((a, b) => (a.n ?? 0) - (b.n ?? 0))
                  .map((f) => (
                    <Note key={f.id} finding={f} fresh={!!before && !before.has(f.id)} paged={!!name} onChange={(c, a) => void change(c, a)} />
                  ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
