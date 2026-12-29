import React, { memo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { plainDollars } from './dollars';
import {
  Copy,
  Pencil,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  MemoryIcon,
} from '@/components/icons';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { rememberMessage } from '@/services/learn';
import { INCOGNITO } from '@/stores/composerStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import { Spinner } from '@/components/ui/spinner';
import { useDrawing } from '@/components/drafts/Diagram';
import { asUrl, PAPER } from '@/services/diagram';
import { cn } from '@/utils';
import type { Attachment, Message } from '@/types';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CitationChip, remarkCitations, type Source } from './Citations';
import type { Doubt } from './doubts';
import { MessageFiles } from '@/components/files/FileTile';

export const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('default', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** An icon button with a tooltip, for the small actions under a message. */
export function ActionButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className="text-muted-foreground"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** "Remember this": the app writes a note or two from one message (T8.1). */
export function RememberButton({ messageId }: { messageId: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const { sessionId } = useParams();
  if (sessionId === INCOGNITO) return null;
  const remember = async () => {
    setState('busy');
    try {
      const notes = await rememberMessage(messageId);
      setState('done');
      const look = () => {
        toast.dismiss(id);
        useUiStore.getState().openNotes(useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.project_id);
      };
      const id = toast(notes.length ? 'Noted' : 'Already noted', {
        description: (
          <>
            {notes.map((n) => n.text).join(' ') || 'Anukri has this in mind.'}
            <button type="button" onClick={look} className="mt-1.5 block cursor-pointer font-medium text-foreground underline-offset-2 hover:underline">
              View notes
            </button>
          </>
        ),
        // It says what was written down, so there is time to read it.
        duration: 8000,
      });
    } catch (e) {
      setState('idle');
      toast.error('Could not note that down', { description: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <ActionButton label={state === 'done' ? 'Noted' : 'Remember this'} onClick={remember} disabled={state === 'busy'}>
      {state === 'busy' ? <Spinner /> : state === 'done' ? <Check /> : <MemoryIcon />}
    </ActionButton>
  );
}

/** A fenced code block: what it is written in, and a copy button that confirms. */
function CodeBlock({ code, language }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-3 overflow-hidden rounded-xl border bg-(--code-bg) text-(--code-fg)">
      <div className="flex h-9 items-center justify-between pr-1.5 pl-4 font-sans text-xs text-muted-foreground">
        <span>{language ?? 'text'}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            await navigator.clipboard.writeText(code.replace(/\n$/, ''));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          aria-label="Copy code"
          className="h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground"
        >
          {copied ? <Check /> : <Copy />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="overflow-x-auto px-4 pt-0.5 pb-3.5 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** A diagram written straight into an answer. Its text shows until it can be drawn. */
function DiagramBlock({ code }: { code: string }) {
  // The wait: while the answer still comes, the text changes many times a second.
  const { drawing, error } = useDrawing(code, 300);
  if (!drawing || error) return <CodeBlock code={code} language="mermaid" />;
  return (
    <div className="my-3 overflow-auto rounded-lg border border-black/5 dark:brightness-90" style={{ background: PAPER }}>
      <img src={asUrl(drawing.svg)} alt="Diagram" width={drawing.width} height={drawing.height} className="mx-auto h-auto max-w-full" />
    </div>
  );
}

/** `memo`: drawing it again makes new elements, which drops the reader's
 *  selection, and a long chat would redraw every answer for every word. */
export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  messageId = 'unknown',
  sources = null,
  doubts,
  inDraft,
}: {
  content: string;
  messageId?: string;
  /** The passages the answer was given; its [n] marks become source chips. */
  sources?: Source[] | null;
  /** What the check did not find in them; the marks behind it say so. */
  doubts?: Doubt[];
  /** The text is a draft: its passages open under it. */
  inDraft?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={sources ? [remarkGfm, remarkMath, remarkCitations] : [remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        code: ({ className, children, ...props }) => {
          // A fenced block with no language has no class; its text always
          // ends in a newline, which inline code never contains.
          const isBlock = className?.includes('language-') || String(children).endsWith('\n');
          const contentStr = String(children);

          // Every fence is a code block. Longer pieces the person keeps are
          // drafts, written by the model's draft tools, not guessed from here.
          return className?.includes('language-mermaid') ? (
            <DiagramBlock code={contentStr} />
          ) : isBlock ? (
            <CodeBlock code={contentStr} language={className?.match(/language-(\S+)/)?.[1]} />
          ) : (
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" {...props}>
              {children}
            </code>
          );
        },
        p: ({ children }) => <p className="mb-3 leading-relaxed last:mb-0">{children}</p>,
        // Markers sit outside, so an item that holds a paragraph keeps its number on the same line.
        ul: ({ children }) => (
          <ul className="mb-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground [&_ol]:mt-1 [&_ul]:mt-1">{children}</ul>
        ),
        ol: ({ children, start }) => (
          // `start`: a list broken by a code block goes on at 4, not again at 1.
          <ol start={start} className="mb-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground [&_ol]:mt-1 [&_ul]:mt-1">{children}</ol>
        ),
        // A checklist line has its box for a marker, so it gets no bullet too.
        li: ({ children, className }) => (
          <li className={cn('pl-1 leading-relaxed [&>p]:mb-1.5', className?.includes('task-list-item') && '-ml-5 list-none')}>
            {children}
          </li>
        ),
        h1: ({ children }) => <h1 className="mt-5 mb-3 text-xl font-semibold text-foreground first:mt-0">{children}</h1>,
        h2: ({ children }) => <h2 className="mt-5 mb-2 text-lg font-semibold text-foreground first:mt-0">{children}</h2>,
        h3: ({ children }) => <h3 className="mt-4 mb-2 text-base font-semibold text-foreground first:mt-0">{children}</h3>,
        blockquote: ({ children }) => (
          <blockquote className="my-3 border-l-2 border-border pl-4 text-muted-foreground">{children}</blockquote>
        ),
        a: ({ href, children }) =>
          href?.startsWith('#source-') && sources ? (
            <CitationChip n={Number(href.slice(8))} sources={sources} messageId={messageId} doubts={doubts} inDraft={inDraft} />
          ) : (
            <a href={href} className="text-primary underline underline-offset-2 hover:opacity-80" target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        // Pictures from the internet are never loaded: the request alone
        // could carry data out (the app's policy also blocks it). Show a link.
        img: ({ src, alt }) =>
          typeof src === 'string' && /^https?:/i.test(src) ? (
            <a
              href={src}
              className="text-primary underline underline-offset-2 hover:opacity-80"
              target="_blank"
              rel="noreferrer"
              title="Pictures from the internet are not loaded. Click to open it in your browser."
            >
              {alt || 'Picture'} (picture link)
            </a>
          ) : (
            <img src={src} alt={alt} className="max-w-full rounded-md" />
          ),
        hr: () => <hr className="my-5 border-border" />,
        table: ({ children }) => (
          <div className="my-3 overflow-x-auto rounded-md border border-border">
            <table className="min-w-full border-collapse text-[13px] [&_tr:last-child>td]:border-b-0">{children}</table>
          </div>
        ),
        // `style` carries the column alignment from the Markdown (`--:`).
        th: ({ children, style }) => (
          <th style={style} className="border-b border-border bg-muted px-3 py-2 text-left font-medium">
            {children}
          </th>
        ),
        td: ({ children, style }) => (
          <td style={style} className="border-b border-border px-3 py-2">
            {children}
          </td>
        ),
      }}
    >
      {plainDollars(content)}
    </ReactMarkdown>
  );
});

/** "< 2 / 3 >" for an answer or question that has more than one version. */
export function VariantSwitch({
  index,
  total,
  onSwitch,
}: {
  index: number;
  total: number;
  onSwitch?: (direction: 'prev' | 'next') => void;
}) {
  return (
    <div className="flex items-center font-mono text-xs text-muted-foreground select-none">
      <ActionButton label="Previous version" onClick={() => onSwitch?.('prev')} disabled={index === 0}>
        <ChevronLeft />
      </ActionButton>
      <span className="tabular-nums">
        {index + 1} / {total}
      </span>
      <ActionButton label="Next version" onClick={() => onSwitch?.('next')} disabled={index === total - 1}>
        <ChevronRight />
      </ActionButton>
    </div>
  );
}

/** What the person wrote. A long paste is folded, so the answer stays near. */
function Said({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const lines = text.split('\n').length;
  const long = lines > 14 || text.length > 1200;
  return (
    <div className="max-w-full rounded-2xl rounded-br-md bg-primary/8 px-4 py-2.5 text-sm leading-relaxed text-foreground dark:bg-primary/12">
      <div className={cn('break-words whitespace-pre-wrap', long && !open && 'max-h-52 overflow-hidden mask-b-from-60%')}>{text}</div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="mt-1.5 flex cursor-pointer items-center gap-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {open ? 'Show less' : lines > 14 ? `Show all ${lines} lines` : 'Show all of it'}
        </button>
      )}
    </div>
  );
}

interface UserMessageProps {
  message: Message;
  onEdit?: (id: string, content: string) => void;
  variantIndex?: number;
  totalVariants?: number;
  onSwitchVariant?: (direction: 'prev' | 'next') => void;
}

export function UserMessage({ message, onEdit, variantIndex, totalVariants, onSwitchVariant }: UserMessageProps) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(message?.content || '');

  if (!message) return null;

  const handleSave = () => {
    if (onEdit && editValue.trim()) {
      onEdit(message.id, editValue.trim());
    }
    setEditing(false);
  };

  let attachments: Attachment[] = [];
  if (message.attachments) {
    try {
      attachments = JSON.parse(message.attachments);
    } catch {
      attachments = [];
    }
  }

  return (
    <div role="article" aria-label="You" className="mb-8 flex justify-end">
      {/* The files stand on their own above the words: a picture is a picture,
          and a document is a sheet, not a line inside a speech bubble. */}
      <div className="group flex max-w-[82%] min-w-0 flex-col items-end gap-2">
        {attachments.length > 0 && <MessageFiles files={attachments} />}
        {editing ? (
          <div className="w-[32rem] max-w-full space-y-2 rounded-2xl border bg-card p-2 shadow-xs">
            <Textarea
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSave();
                }
                if (e.key === 'Escape') setEditing(false);
              }}
              autoFocus
              aria-label="Edit message"
              className="min-h-20 resize-none border-0 shadow-none focus-visible:ring-0"
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditing(false);
                  setEditValue(message.content);
                }}
              >
                Cancel
              </Button>
              <Button size="sm" onClick={handleSave} disabled={!editValue.trim()}>
                Send
              </Button>
            </div>
          </div>
        ) : (
          <div className={cn('relative flex max-w-full justify-end', !message.content && 'min-h-1 w-full')}>
            {message.content && <Said text={message.content} />}
            <div className="absolute right-0 -bottom-8 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <span className="mr-1 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums select-none">{timeOf(message.created_at)}</span>
              {/* An edited question keeps its first version, and this is the way back to it. */}
              {totalVariants !== undefined && totalVariants > 1 && variantIndex !== undefined && (
                <VariantSwitch index={variantIndex} total={totalVariants} onSwitch={onSwitchVariant} />
              )}
              <RememberButton messageId={message.id} />
              {onEdit && (
                <ActionButton label="Edit message" onClick={() => setEditing(true)}>
                  <Pencil />
                </ActionButton>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
