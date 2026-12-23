import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Sparkles, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useUiStore } from '@/stores/uiStore';
import { cn, formatRelativeTime } from '@/utils';
import { linesOf, shown, withLine } from './lines';

/** Where a note that Anukri took came from (`Origin` in core/learn.rs). */
export interface Origin {
  text: string;
  session_id: string;
  title: string;
  at: string;
}

const LINE = 'field-sizing-content block w-full resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground';

/**
 * One line to write in. Enter or a click elsewhere saves it, Escape does not,
 * and leaving the page saves it too: typed text is never lost (T9.37).
 */
function NoteInput({
  initial = '',
  label,
  placeholder,
  room,
  autoFocus,
  onDone,
}: {
  initial?: string;
  label: string;
  placeholder?: string;
  /** Letters that still fit. */
  room: number;
  autoFocus?: boolean;
  onDone: (text: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const latest = useRef({ value, onDone });
  latest.current = { value, onDone };
  const finish = (save: boolean) => {
    const text = latest.current.value.trim();
    latest.current.value = initial;
    setValue(initial);
    latest.current.onDone(save && text !== initial ? text : null);
  };
  useEffect(
    () => () => {
      const { value: text, onDone: done } = latest.current;
      if (text.trim() !== initial) done(text.trim());
    },
    [initial],
  );

  return (
    <textarea
      value={value}
      rows={1}
      maxLength={room}
      aria-label={label}
      placeholder={placeholder}
      autoFocus={autoFocus}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          finish(true);
        }
        if (e.key === 'Escape') {
          // Not the window around it.
          e.stopPropagation();
          finish(false);
        }
      }}
      className={LINE}
    />
  );
}

/** The notes of one block, one row each (T8.19). Click one to change it. */
export function NoteList({
  content,
  cap,
  origins,
  example,
  onSave,
}: {
  content: string;
  /** The most letters the whole block holds. */
  cap: number;
  origins: Origin[];
  example?: string;
  onSave: (content: string) => void;
}) {
  const navigate = useNavigate();
  const closeNotes = useUiStore((s) => s.closeNotes);
  const [editing, setEditing] = useState<string | null>(null);
  const lines = linesOf(content);
  const left = Math.max(0, cap - content.length - 1);
  const save = (old: string | null, text: string) => {
    const next = withLine(content, old, text);
    if (next !== content) onSave(next);
  };

  return (
    <ul className="divide-y rounded-xl border bg-card">
      {lines.map((line, i) => {
        const from = origins.find((o) => o.text.trim() === line);
        return (
          <li key={`${i}-${line}`} className="group/note relative flex items-start gap-2 py-2.5 pr-2 pl-4">
            <div className="min-w-0 flex-1">
              {editing === line ? (
                <NoteInput
                  initial={line}
                  label="Change the note"
                  room={left + line.length}
                  autoFocus
                  onDone={(text) => {
                    setEditing(null);
                    if (text !== null) save(line, text);
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(line)}
                  title="Click to change it"
                  className="block w-full cursor-text text-left text-sm leading-relaxed break-words outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                >
                  {shown(line)}
                </button>
              )}
              {from && (
                <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                  <Sparkles className="size-3 shrink-0" />
                  <span className="shrink-0">Anukri noted this {formatRelativeTime(from.at)} ago, in</span>
                  <button
                    type="button"
                    className="relative z-10 min-w-0 cursor-pointer truncate underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => {
                      closeNotes();
                      navigate(`/chat/${from.session_id}`);
                    }}
                  >
                    {from.title}
                  </button>
                </p>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete the note: ${shown(line)}`}
              title="Delete"
              onClick={() => save(line, '')}
              className="relative z-10 -my-1 shrink-0 text-muted-foreground opacity-0 group-hover/note:opacity-100 focus-visible:opacity-100"
            >
              <X />
            </Button>
          </li>
        );
      })}
      <li className={cn('flex items-start gap-2.5 py-2.5 pr-4 pl-3.5 text-muted-foreground', left === 0 && 'hidden')}>
        <Plus className="mt-0.5 size-[18px] shrink-0" />
        <div className="min-w-0 flex-1 text-foreground">
          <NoteInput
            label="Add a note"
            placeholder={lines.length === 0 && example ? example : 'Add a note'}
            room={left}
            onDone={(text) => text && save(null, text)}
          />
        </div>
      </li>
    </ul>
  );
}
