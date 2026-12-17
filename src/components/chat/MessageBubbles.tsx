import React, { useState, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import {
  Copy,
  RotateCcw,
  Pencil,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Brain,
  GitBranch,
  Wrench,
  Code2,
} from 'lucide-react';
import { useCanvasStore } from '@/stores/canvasStore';
import { cn, parseThinking } from '@/utils';
import type { Message } from '@/types';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { CitationChip, remarkCitations, type Source } from './Citations';
import { AttachmentThumbnail } from './AttachmentThumbnail';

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

/** The model's thinking, folded away under one line. */
function ThinkingBlock({ text, live, defaultOpen }: { text: string; live?: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  useEffect(() => {
    if (live) setOpen(true);
  }, [live]);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mb-3 rounded-r-lg border-l-2 border-primary bg-sidebar/40 py-1 pr-2 pl-2">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 w-full justify-start gap-2 px-2 text-xs font-medium text-muted-foreground">
          <Brain className={cn('text-primary', live && 'animate-pulse')} />
          {live ? 'Thinking' : 'Thought process'}
          <ChevronDown className={cn('ml-auto transition-transform', open && 'rotate-180')} />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-2 pt-2 pb-1 text-xs leading-relaxed text-muted-foreground">
        <MarkdownRenderer content={text + (live ? ' █' : '')} />
      </CollapsibleContent>
    </Collapsible>
  );
}

const ArtifactBlock = ({
  artifact,
  isStreamingThis,
}: {
  artifact: import('@/stores/canvasStore').Artifact;
  isStreamingThis: boolean;
}) => {
  const { activeArtifact, versions, registerArtifact, openArtifact } = useCanvasStore();

  useEffect(() => {
    registerArtifact(artifact);
  }, [artifact.content]);

  useEffect(() => {
    if (isStreamingThis) {
      openArtifact(artifact);
    }
  }, [isStreamingThis, artifact.id]);

  const versionNum =
    versions
      .filter((v) => (v.identifier || v.type) === (artifact.identifier || artifact.type))
      .findIndex((v) => v.id === artifact.id) + 1;
  const isActive = activeArtifact?.id === artifact.id;

  return (
    <Item
      asChild
      variant="outline"
      className={cn('my-4 cursor-pointer bg-card shadow-xs hover:bg-accent', isActive && 'border-primary ring-1 ring-primary/20')}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openArtifact(artifact);
        }}
      >
        <ItemContent>
          <ItemTitle>{artifact.title}</ItemTitle>
          <ItemDescription>Code · Version {versionNum > 0 ? versionNum : 1}</ItemDescription>
        </ItemContent>
        <ItemMedia variant="icon" className="size-10 bg-(--code-bg) text-(--code-fg)">
          <Code2 />
        </ItemMedia>
      </button>
    </Item>
  );
};

/** A fenced code block with a copy button that confirms. */
function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative my-3">
      <pre className="custom-scrollbar overflow-x-auto rounded-lg bg-(--code-bg) px-4 py-3 font-mono text-xs leading-relaxed text-(--code-fg)">
        <code>{code}</code>
      </pre>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={async () => {
          await navigator.clipboard.writeText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        aria-label="Copy code"
        title="Copy code"
        className="absolute top-2 right-2 text-(--code-fg) opacity-60 hover:bg-white/10 hover:text-(--code-fg) hover:opacity-100"
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

export const MarkdownRenderer = ({
  content,
  messageId = 'unknown',
  messageIndex = -1,
  isStreaming = false,
  sources = null,
}: {
  content: string;
  messageId?: string;
  messageIndex?: number;
  isStreaming?: boolean;
  /** The passages the answer was given; its [n] marks become source chips. */
  sources?: Source[] | null;
}) => {
  let artifactIndex = 0;
  return (
    <ReactMarkdown
      remarkPlugins={sources ? [remarkGfm, remarkMath, remarkCitations] : [remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        code: ({ className, children, ...props }) => {
          // A fenced block with no language has no class; its text always
          // ends in a newline, which inline code never contains.
          const isBlock = className?.includes('language-') || String(children).endsWith('\n');
          const language = className?.replace('language-', '') || '';
          const contentStr = String(children);

          const numLines = contentStr.split('\n').length;
          const isExplicitArtifact = ['canvas', 'artifact'].includes(language.toLowerCase());
          const isAppArtifact = ['html', 'react', 'mermaid'].includes(language.toLowerCase()) && numLines > 15;
          const isArtifact = isBlock && (isExplicitArtifact || isAppArtifact);

          if (isArtifact) {
            artifactIndex++;
            let filename = '';
            const lines = contentStr.split('\n');
            const firstLine = lines[0]?.trim() || '';
            const filenameMatch =
              firstLine.match(/filename=["']?([^"'\s>]+)["']?/i) || firstLine.match(/([a-zA-Z0-9_\-.]+\.[a-zA-Z0-9]+)/i);

            if (
              firstLine.includes('filename') ||
              firstLine.startsWith('<!--') ||
              firstLine.startsWith('//') ||
              firstLine.startsWith('/*')
            ) {
              if (filenameMatch && filenameMatch[1]) {
                filename = filenameMatch[1];
              }
            }

            const identifier = filename || language || 'code';
            const title = filename || `${language.toUpperCase() || 'Code'} Artifact`;
            const baseId = messageIndex >= 0 ? `idx-${messageIndex}` : messageId;

            const artifact = {
              id: `${baseId}-${language}-${artifactIndex}`,
              title,
              type: language || 'code',
              content: contentStr,
              identifier,
            };

            return <ArtifactBlock artifact={artifact} isStreamingThis={isStreaming} />;
          }

          return isBlock ? (
            <CodeBlock code={contentStr} />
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
        ol: ({ children }) => (
          <ol className="mb-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground [&_ol]:mt-1 [&_ul]:mt-1">{children}</ol>
        ),
        li: ({ children }) => <li className="pl-1 leading-relaxed [&>p]:mb-1.5">{children}</li>,
        h1: ({ children }) => <h1 className="mt-5 mb-3 text-xl font-semibold text-foreground first:mt-0">{children}</h1>,
        h2: ({ children }) => <h2 className="mt-5 mb-2 text-lg font-semibold text-foreground first:mt-0">{children}</h2>,
        h3: ({ children }) => <h3 className="mt-4 mb-2 text-base font-semibold text-foreground first:mt-0">{children}</h3>,
        blockquote: ({ children }) => (
          <blockquote className="my-3 border-l-2 border-border pl-4 text-muted-foreground">{children}</blockquote>
        ),
        a: ({ href, children }) =>
          href?.startsWith('#source-') && sources ? (
            <CitationChip n={Number(href.slice(8))} sources={sources} />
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
      {content}
    </ReactMarkdown>
  );
};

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

interface UserMessageProps {
  message: Message;
  onEdit?: (id: string, content: string) => void;
  variantIndex?: number;
  totalVariants?: number;
  onSwitchVariant?: (direction: 'prev' | 'next') => void;
}

export function UserMessage({ message, onEdit }: UserMessageProps) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(message?.content || '');

  if (!message) return null;

  const handleSave = () => {
    if (onEdit && editValue.trim()) {
      onEdit(message.id, editValue.trim());
    }
    setEditing(false);
  };

  let attachments: any[] = [];
  if (message.attachments) {
    try {
      attachments = JSON.parse(message.attachments);
    } catch {
      attachments = [];
    }
  }
  const images = attachments.filter((att) => att.type === 'image');
  const others = attachments.filter((att) => att.type !== 'image');

  return (
    <div className="mb-6 flex justify-end">
      <div className="group max-w-[70%]">
        {editing ? (
          <div className="w-[32rem] max-w-full space-y-2 rounded-xl border bg-card p-2">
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
          <div className="relative">
            <div className="rounded-2xl rounded-tr-sm bg-muted px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-foreground">
              {images.length === 1 && (
                <div className="mb-3">
                  <AttachmentThumbnail
                    attachment={images[0]}
                    className="h-auto max-h-72 w-full max-w-sm rounded-lg object-cover shadow-sm"
                    fallbackClassName="flex h-48 w-full max-w-sm animate-pulse items-center justify-center rounded-lg bg-muted"
                  />
                </div>
              )}
              {images.length > 1 && (
                <div className="custom-scrollbar -mx-1 mb-3 flex snap-x gap-2 overflow-x-auto px-1 pb-2">
                  {images.map((att) => (
                    <div key={att.id} className="shrink-0 snap-start">
                      <AttachmentThumbnail
                        attachment={att}
                        className="size-48 rounded-lg object-cover shadow-sm"
                        fallbackClassName="flex size-48 animate-pulse items-center justify-center rounded-lg bg-muted"
                      />
                    </div>
                  ))}
                </div>
              )}
              {others.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {others.map((att: any) => (
                    <AttachmentThumbnail key={att.id} attachment={att} />
                  ))}
                </div>
              )}
              {message.content}
            </div>
            <div className="absolute right-0 -bottom-8 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <span className="font-mono text-[10px] text-muted-foreground select-none">{timeOf(message.created_at)}</span>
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

interface AssistantMessageProps {
  message: Message;
  onCopy?: () => void;
  onRegenerate?: () => void;
  onFork?: () => void;
  isLast?: boolean;
  variantIndex?: number;
  totalVariants?: number;
  onSwitchVariant?: (direction: 'prev' | 'next') => void;
  isIntermediate?: boolean;
}

export function AssistantMessage({
  message,
  onCopy,
  onRegenerate,
  onFork,
  isLast,
  variantIndex,
  totalVariants,
  onSwitchVariant,
  isIntermediate,
}: AssistantMessageProps) {
  const [copied, setCopied] = useState(false);

  if (!message) return null;

  const { thinking, content: mainContent } = parseThinking(message.content);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(mainContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onCopy?.();
  };

  let toolCalls: any[] = [];
  try {
    if (message.tool_calls) toolCalls = JSON.parse(message.tool_calls);
  } catch {
    toolCalls = [];
  }

  return (
    <div className={cn('group', isIntermediate ? 'mb-2' : 'mb-6')}>
      {thinking && <ThinkingBlock text={thinking} />}

      {toolCalls.length > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-r-lg border-l-2 border-warning bg-warning/10 py-2 pr-3 pl-4 text-xs font-medium">
          <Wrench className="size-3.5 text-warning" />
          Used tools: {toolCalls.map((tc: any) => tc.function.name).join(', ')}
        </div>
      )}

      <div className="prose prose-sm max-w-none text-foreground">
        <MarkdownRenderer content={mainContent} />
      </div>

      {!isIntermediate && (
        <div className="mt-2 flex items-center justify-between opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <div className="flex items-center gap-0.5">
            <ActionButton label={copied ? 'Copied' : 'Copy'} onClick={handleCopy}>
              {copied ? <Check /> : <Copy />}
            </ActionButton>
            {isLast && onRegenerate && (
              <ActionButton label="Answer again" onClick={onRegenerate}>
                <RotateCcw />
              </ActionButton>
            )}
            {onFork && (
              <ActionButton label="Branch into a new chat" onClick={onFork}>
                <GitBranch />
              </ActionButton>
            )}
            {totalVariants !== undefined && totalVariants > 1 && variantIndex !== undefined && (
              <VariantSwitch index={variantIndex} total={totalVariants} onSwitch={onSwitchVariant} />
            )}
          </div>
          <span className="pr-2 font-mono text-[10px] text-muted-foreground select-none">{timeOf(message.created_at)}</span>
        </div>
      )}
    </div>
  );
}

interface StreamingMessageProps {
  content: string;
}

export function StreamingMessage({ content }: StreamingMessageProps) {
  const { thinking, content: mainContent, isThinking } = parseThinking(content);

  return (
    <div className="mb-6">
      {thinking && <ThinkingBlock text={thinking} live={isThinking} defaultOpen />}

      <div className="prose prose-sm max-w-none text-foreground">
        {mainContent ? (
          <MarkdownRenderer content={mainContent} />
        ) : (
          !isThinking && (
            <div className="flex h-5 items-center gap-1" aria-label="Writing">
              {[0, 150, 300].map((d) => (
                <span key={d} className="size-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${d}ms` }} />
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
}

export function ToolMessage({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <div className="mb-2 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs text-muted-foreground opacity-75 transition-opacity hover:opacity-100">
      <div className="mb-1 flex items-center gap-2 font-semibold text-foreground">
        <Wrench className="size-3.5" />
        Tool result ({message.tool_call_id || 'unknown'})
      </div>
      <pre className="whitespace-pre-wrap">{message.content}</pre>
    </div>
  );
}
