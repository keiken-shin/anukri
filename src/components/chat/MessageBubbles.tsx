import React, { useState, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { Copy, RotateCcw, Edit2, Check, ChevronDown, ChevronUp, Brain, GitBranch, FileText, Image as ImageIcon, Wrench, ExternalLink, Code2 } from 'lucide-react';
import { useCanvasStore } from '@/stores/canvasStore';
import { cn } from '@/utils';
import { CitationChip, remarkCitations, type Source } from './Citations';

const ArtifactBlock = ({ 
  artifact, 
  isStreamingThis 
}: { 
  artifact: import('@/stores/canvasStore').Artifact, 
  isStreamingThis: boolean 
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

  const versionNum = versions.filter(v => (v.identifier || v.type) === (artifact.identifier || artifact.type)).findIndex(v => v.id === artifact.id) + 1;
  const displayVersion = versionNum > 0 ? versionNum : 1;
  const isActive = activeArtifact?.id === artifact.id;

  return (
    <div 
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openArtifact(artifact);
      }}
      className={cn(
        "my-4 p-4 rounded-xl border flex items-center justify-between cursor-pointer transition-all duration-200 group bg-card hover:bg-zinc-50 shadow-sm",
        isActive ? "border-blue-500 ring-1 ring-blue-500/20" : "border-zinc-200"
      )}
    >
      <div className="flex flex-col gap-1">
        <div className="font-medium text-zinc-900 text-sm">
          {artifact.title}
        </div>
        <div className="text-xs text-zinc-500 font-medium">
          Code • Version {displayVersion}
        </div>
      </div>
      <div className="w-10 h-10 bg-(--code-bg) rounded-lg flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform flex-shrink-0">
        <Code2 className="w-5 h-5 text-(--code-fg)" />
      </div>
    </div>
  );
};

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
            const filenameMatch = firstLine.match(/filename=["']?([^"'\s>]+)["']?/i) || firstLine.match(/([a-zA-Z0-9_\-.]+\.[a-zA-Z0-9]+)/i);
            
            if (firstLine.includes('filename') || firstLine.startsWith('<!--') || firstLine.startsWith('//') || firstLine.startsWith('/*')) {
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
              identifier
            };
            
            return <ArtifactBlock artifact={artifact} isStreamingThis={isStreaming} />;
          }

          return isBlock ? (
            <div className="relative my-3">
              <pre className="bg-(--code-bg) text-(--code-fg) rounded-lg px-4 py-3 overflow-x-auto text-xs font-mono leading-relaxed custom-scrollbar">
                <code>{children}</code>
              </pre>
              <button
                onClick={() => navigator.clipboard.writeText(String(children))}
                className="absolute top-2 right-2 p-1.5 rounded text-zinc-500 hover:text-zinc-400 hover:bg-zinc-800 transition-colors"
                aria-label="Copy code"
                title="Copy code"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <code className="px-1.5 py-0.5 bg-zinc-100 text-zinc-800 rounded text-xs font-mono" {...props}>
              {children}
            </code>
          );
        },
        p: ({ children }) => <p className="mb-3 last:mb-0 leading-relaxed">{children}</p>,
        // Markers sit outside, so an item that holds a paragraph keeps its number on the same line.
        ul: ({ children }) => <ul className="list-disc pl-5 mb-3 space-y-1.5 marker:text-zinc-400 [&_ul]:mt-1 [&_ol]:mt-1">{children}</ul>,
        ol: ({ children }) => <ol className="list-decimal pl-5 mb-3 space-y-1.5 marker:text-muted-foreground [&_ul]:mt-1 [&_ol]:mt-1">{children}</ol>,
        li: ({ children }) => <li className="pl-1 leading-relaxed [&>p]:mb-1.5">{children}</li>,
        h1: ({ children }) => <h1 className="text-xl font-semibold mt-5 mb-3 first:mt-0 text-foreground">{children}</h1>,
        h2: ({ children }) => <h2 className="text-lg font-semibold mt-5 mb-2 first:mt-0 text-foreground">{children}</h2>,
        h3: ({ children }) => <h3 className="text-base font-semibold mt-4 mb-2 first:mt-0 text-foreground">{children}</h3>,
        blockquote: ({ children }) => (
          <blockquote className="border-l-2 border-zinc-300 pl-4 my-3 text-muted-foreground">{children}</blockquote>
        ),
        a: ({ href, children }) => href?.startsWith('#source-') && sources ? (
          <CitationChip n={Number(href.slice(8))} sources={sources} />
        ) : (
          <a href={href} className="text-primary underline underline-offset-2 hover:opacity-80" target="_blank" rel="noreferrer">{children}</a>
        ),
        hr: () => <hr className="border-border my-5" />,
        table: ({ children }) => (
          <div className="overflow-x-auto my-3 rounded-md border border-border">
            <table className="min-w-full text-[13px] border-collapse [&_tr:last-child>td]:border-b-0">{children}</table>
          </div>
        ),
        // `style` carries the column alignment from the Markdown (`--:`).
        th: ({ children, style }) => <th style={style} className="px-3 py-2 bg-muted border-b border-border font-medium text-left">{children}</th>,
        td: ({ children, style }) => <td style={style} className="px-3 py-2 border-b border-border">{children}</td>,
      }}
    >
      {content}
    </ReactMarkdown>
  );
};
import { parseThinking } from '@/utils';
import type { Message } from '@/types';
import { AttachmentThumbnail } from './AttachmentThumbnail';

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

  return (
    <div className="flex justify-end mb-6">
      <div className="max-w-[70%] group">
        {editing ? (
          <div className="border border-zinc-200 rounded-xl overflow-hidden">
            <textarea
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              autoFocus
              className="w-full px-4 py-3 text-sm text-zinc-800 outline-none resize-none min-h-[80px] bg-card"
            />
            <div className="flex gap-2 px-3 pb-3">
              <button
                onClick={handleSave}
                className="px-3 py-1 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                Save
              </button>
              <button
                onClick={() => { setEditing(false); setEditValue(message.content); }}
                className="px-3 py-1 text-xs rounded-md text-zinc-500 hover:bg-zinc-100 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="relative">
            <div className="bg-zinc-100 rounded-2xl rounded-tr-sm px-4 py-3 text-sm text-zinc-800 leading-relaxed whitespace-pre-wrap">
              {(() => {
                let parsedAttachments: any[] = [];
                if (message.attachments) {
                  try {
                    parsedAttachments = JSON.parse(message.attachments);
                  } catch (e) {}
                }

                const images = parsedAttachments.filter(att => att.type === 'image');
                const others = parsedAttachments.filter(att => att.type !== 'image');
                
                return (
                  <>
                    {images.length === 1 && (
                      <div className="mb-3">
                        <AttachmentThumbnail
                          attachment={images[0]}
                          className="w-full max-w-sm h-auto max-h-72 object-cover rounded-lg shadow-sm"
                          fallbackClassName="w-full max-w-sm h-48 bg-zinc-200 animate-pulse rounded-lg flex items-center justify-center"
                        />
                      </div>
                    )}
                    {images.length > 1 && (
                      <div className="flex overflow-x-auto snap-x gap-2 mb-3 pb-2 -mx-1 px-1 custom-scrollbar">
                        {images.map(att => (
                          <div key={att.id} className="snap-start shrink-0">
                            <AttachmentThumbnail
                              attachment={att}
                              className="w-48 h-48 object-cover rounded-lg shadow-sm"
                              fallbackClassName="w-48 h-48 bg-zinc-200 animate-pulse rounded-lg flex items-center justify-center"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {others.length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-2">
                        {others.map((att: any) => (
                          <AttachmentThumbnail key={att.id} attachment={att} />
                        ))}
                      </div>
                    )}
                    {message.content}
                  </>
                );
              })()}
            </div>
            <div className="absolute -bottom-6 right-0 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-2">
              <span className="text-[10px] text-zinc-400 font-mono select-none">
                {new Intl.DateTimeFormat('default', { hour: 'numeric', minute: '2-digit' }).format(new Date(message.created_at))}
              </span>
              {onEdit && (
                <button
                  onClick={() => setEditing(true)}
                  className="text-zinc-400 hover:text-zinc-600 p-1"
                  aria-label="Edit message"
                  title="Edit message"
                >
                  <Edit2 className="h-4 w-4" />
                </button>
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

export function AssistantMessage({ message, onCopy, onRegenerate, onFork, isLast, variantIndex, totalVariants, onSwitchVariant, isIntermediate }: AssistantMessageProps) {
  const [copied, setCopied] = useState(false);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);

  if (!message) return null;

  const { thinking, content: mainContent } = parseThinking(message.content);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(mainContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onCopy?.();
  };

  let toolCalls = [];
  try {
    if (message.tool_calls) toolCalls = JSON.parse(message.tool_calls);
  } catch (e) {}

  return (
    <div className={cn("group", isIntermediate ? "mb-2" : "mb-6")}>
      {thinking && (
        <div className="mb-3 border-l-2 border-primary bg-sidebar/40 pl-4 py-2 pr-3 rounded-r-lg max-w-none">
          <button
            onClick={() => setThinkingExpanded(!thinkingExpanded)}
            className="flex items-center gap-2 text-xs font-semibold text-zinc-500 hover:text-zinc-800 transition-colors select-none w-full text-left"
          >
            <Brain className="h-3.5 w-3.5 text-primary" />
            <span>Thought Process</span>
            {thinkingExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-zinc-400 ml-auto" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400 ml-auto" />
            )}
          </button>
          {thinkingExpanded && (
            <div className="mt-2 text-xs text-zinc-500 border-t border-zinc-200/50 pt-2 leading-relaxed">
              <MarkdownRenderer content={thinking} />
            </div>
          )}
        </div>
      )}

      {toolCalls.length > 0 && (
        <div className="mb-3 border-l-2 border-orange-500 bg-orange-50/50 pl-4 py-2 pr-3 rounded-r-lg max-w-none text-xs text-orange-900">
          <div className="flex items-center gap-2 font-semibold">
            <Wrench className="h-3.5 w-3.5 text-orange-500" />
            Used tools: {toolCalls.map((tc: any) => tc.function.name).join(', ')}
          </div>
        </div>
      )}

      <div className="prose prose-sm max-w-none text-zinc-700">
        <MarkdownRenderer content={mainContent} />
      </div>

      {/* Action buttons */}
      {!isIntermediate && (
        <div className="flex items-center justify-between mt-2 opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="flex items-center gap-2">
          <button
          onClick={handleCopy}
          className="flex items-center justify-center p-1.5 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded transition-colors"
          aria-label="Copy response"
          title="Copy response"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </button>
        {isLast && onRegenerate && (
          <button
            onClick={onRegenerate}
            className="flex items-center justify-center p-1.5 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded transition-colors"
            aria-label="Regenerate response"
            title="Regenerate response"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        )}
        {onFork && (
          <button
            onClick={onFork}
            className="flex items-center justify-center p-1.5 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded transition-colors"
            aria-label="Branch to new session"
            title="Branch to new session"
          >
            <GitBranch className="h-4 w-4" />
          </button>
        )}
        
        {totalVariants !== undefined && totalVariants > 1 && variantIndex !== undefined && (
          <div className="flex items-center gap-2 ml-2 text-xs text-zinc-500 font-mono select-none">
            <button
              onClick={() => onSwitchVariant?.('prev')}
              disabled={variantIndex === 0}
              className="p-1 hover:text-zinc-800 disabled:opacity-30 disabled:hover:text-zinc-500 transition-colors"
            >
              {'<'}
            </button>
            <span>{variantIndex + 1} / {totalVariants}</span>
            <button
              onClick={() => onSwitchVariant?.('next')}
              disabled={variantIndex === totalVariants - 1}
              className="p-1 hover:text-zinc-800 disabled:opacity-30 disabled:hover:text-zinc-500 transition-colors"
            >
              {'>'}
            </button>
          </div>
        )}
        </div>
        <div className="text-[10px] text-zinc-400 font-mono select-none pr-2">
          {new Intl.DateTimeFormat('default', { hour: 'numeric', minute: '2-digit' }).format(new Date(message.created_at))}
        </div>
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
  const [thinkingExpanded, setThinkingExpanded] = useState(true);

  // Auto-expand thinking when thinking starts or continues
  useEffect(() => {
    if (isThinking) {
      setThinkingExpanded(true);
    }
  }, [isThinking]);

  return (
    <div className="mb-6">
      {thinking && (
        <div className="mb-3 border-l-2 border-primary bg-sidebar/40 pl-4 py-2 pr-3 rounded-r-lg max-w-none">
          <button
            onClick={() => setThinkingExpanded(!thinkingExpanded)}
            className="flex items-center gap-2 text-xs font-semibold text-zinc-500 hover:text-zinc-800 transition-colors select-none w-full text-left"
          >
            <Brain className={cn("h-3.5 w-3.5 text-primary", isThinking && "animate-pulse")} />
            <span>{isThinking ? 'Thinking...' : 'Thought Process'}</span>
            {thinkingExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-zinc-400 ml-auto" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400 ml-auto" />
            )}
          </button>
          {thinkingExpanded && (
            <div className="mt-2 text-xs text-zinc-500 border-t border-zinc-200/50 pt-2 leading-relaxed">
              <MarkdownRenderer content={thinking + (isThinking ? ' █' : '')} />
            </div>
          )}
        </div>
      )}

      <div className="prose prose-sm max-w-none text-zinc-700">
        {mainContent ? (
          <MarkdownRenderer content={mainContent} />
        ) : (
          !isThinking && (
            <div className="flex gap-1 items-center h-5">
              <div className="h-1.5 w-1.5 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '0ms' }} />
              <div className="h-1.5 w-1.5 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '150ms' }} />
              <div className="h-1.5 w-1.5 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '300ms' }} />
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
    <div className="mb-2">
      <div className="text-xs font-mono text-zinc-500 bg-zinc-50 p-3 rounded-lg border border-zinc-200 overflow-x-auto opacity-75 hover:opacity-100 transition-opacity">
        <div className="font-semibold mb-1 text-zinc-700 flex items-center gap-2">
          <Wrench className="h-3.5 w-3.5 text-zinc-500" />
          Tool Result ({message.tool_call_id || 'unknown'})
        </div>
        <pre className="whitespace-pre-wrap">{message.content}</pre>
      </div>
    </div>
  );
}
