import React, { useState, useEffect } from 'react';
import { AlertCircle, Copy, RotateCcw, Check, ChevronRight, GitBranch, Wrench, Clock, CircleCheck } from '@/components/icons';
import { cn, parseThinking } from '@/utils';
import { toolDid, toolDoing } from '@/utils/toolWords';
import { isError } from '@/services/history';
import { useUiStore } from '@/stores/uiStore';
import type { Message } from '@/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Item, ItemContent, ItemDescription, ItemFooter, ItemTitle } from '@/components/ui/item';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ActionButton, RememberButton, MarkdownRenderer, VariantSwitch, timeOf } from './MessageBubbles';
import { SaveAnswerMenu } from './SaveAnswerMenu';
import { FileCard, madeFiles } from './FileCard';
import { DraftCard } from '@/components/drafts/DraftCard';
import { draftWrites } from '@/components/drafts/writes';
import { parseSources, withSourceList } from './Citations';
import { RunDetails, type RunRow } from './RunDetails';
import { Working } from './Working';

/** Raw text or JSON a tool returned, in a small scrolling box. */
function RawResult({ text }: { text: string }) {
  return (
    <ScrollArea className="mt-2 rounded-md border bg-card [&>[data-slot=scroll-area-viewport]]:max-h-60">
      <pre className="m-0 p-3 font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">{text}</pre>
    </ScrollArea>
  );
}

/**
 * A tool's result as text a person can read: its longest piece of text when it
 * has one (a file, the output of a command), else one line for each part.
 */
function resultText(v: unknown, depth = 0): string {
  if (v === null || typeof v !== 'object') return String(v ?? '');
  const pad = '  '.repeat(depth);
  if (Array.isArray(v)) return v.map((x) => `${pad}${resultText(x, depth).trimStart()}`).join('\n');
  return Object.entries(v)
    .filter(([, x]) => x !== null && x !== '' && !(Array.isArray(x) && x.length === 0))
    .map(([k, x]) => {
      const text = resultText(x, depth + 1);
      return `${pad}${k.replace(/_/g, ' ')}:${text.includes('\n') ? '\n' : ' '}${text.includes('\n') ? text : text.trimStart()}`;
    })
    .join('\n');
}

const ToolResultCard = ({ content, name }: { content: string; name?: string }) => {
  let parsed: any;
  try {
    parsed = JSON.parse(content);
  } catch {
    return <RawResult text={content} />;
  }

  if (name === 'read_link' && typeof parsed.text === 'string') {
    return (
      <div className="mt-2 space-y-1">
        <a href={/^https?:/i.test(parsed.url) ? parsed.url : `https://${parsed.url}`} target="_blank" rel="noreferrer" className="text-sm font-medium hover:underline">
          {parsed.title || parsed.url}
        </a>
        <RawResult text={parsed.text} />
      </div>
    );
  }

  if (name === 'web_search') {
    const query = parsed.query && (
      <p className="mb-1 text-xs text-muted-foreground">
        Searched for <span className="font-medium text-foreground">"{parsed.query}"</span>
      </p>
    );
    if (parsed.status || (parsed.results && parsed.results.length === 0)) {
      return (
        <div className="mt-2 space-y-2">
          {query}
          <Item variant="outline" size="sm">
            <ItemContent>
              <ItemDescription className="italic">{parsed.status || 'No results found.'}</ItemDescription>
            </ItemContent>
          </Item>
        </div>
      );
    }
    if (Array.isArray(parsed.results)) {
      return (
        <div className="mt-2 space-y-2">
          {query}
          <div className="flex flex-col gap-2">
            {parsed.results.map((res: any, idx: number) => (
              <Item key={idx} variant="outline" size="sm" asChild className="bg-card hover:bg-accent">
                <a href={res.url} target="_blank" rel="noreferrer">
                  <ItemContent>
                    <ItemTitle className="line-clamp-1 text-primary">{res.title || res.url}</ItemTitle>
                    <ItemDescription className="line-clamp-2">{res.snippet}</ItemDescription>
                  </ItemContent>
                  <ItemFooter className="truncate text-[10px] text-muted-foreground">{res.url}</ItemFooter>
                </a>
              </Item>
            ))}
          </div>
        </div>
      );
    }
  }
  if (typeof parsed?.error === 'string') return <p className="mt-1 text-xs text-destructive">{parsed.error}</p>;
  return <RawResult text={resultText(parsed)} />;
};

const ToolCallNode = ({ calls, results }: { calls: any[]; results: any[] }) => {
  const did = calls.map((tc: any) => // No result yet: it is still asking or working, so it has not done it.
    results?.length ? toolDid(tc.function.name, tc.function.arguments) : toolDoing(tc.function.name),
  ).join(' · ');
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="group/tool h-7 max-w-full justify-start gap-1.5 px-1.5 font-medium">
          <ChevronRight className="transition-transform group-data-[state=open]/tool:rotate-90" />
          <span className="truncate">{did}</span>
        </Button>
      </CollapsibleTrigger>
      {results?.length > 0 && (
        <CollapsibleContent className="mt-1 ml-2 flex flex-col gap-3 border-l pl-4">
          {results.map((res: any, idx: number) => {
            const call = calls.find((tc: any) => tc.id === res.tool_call_id);
            return <ToolResultCard key={idx} content={res.content} name={call?.function?.name || res.name || calls[0]?.function?.name} />;
          })}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
};

const ThoughtNode = ({ content }: { content: string }) => {
  const [expanded, setExpanded] = useState(false);
  const [isClamped, setIsClamped] = useState(false);
  const contentRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (contentRef.current && contentRef.current.scrollHeight > 100) setIsClamped(true);
  }, [content]);

  return (
    <div className="relative">
      <div
        ref={contentRef}
        className={cn(
          'prose prose-sm max-w-none leading-relaxed text-muted-foreground prose-p:my-1',
          !expanded && 'relative max-h-24 overflow-hidden'
        )}
      >
        <MarkdownRenderer content={content} />
        {!expanded && isClamped && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-background to-transparent" />
        )}
      </div>
      {isClamped && (
        <Button variant="link" size="sm" onClick={() => setExpanded(!expanded)} className="h-auto px-0 text-xs text-foreground">
          {expanded ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  );
};

/** An answer that failed: what to do, then the reason for whoever needs it. */
function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const offline = /could not reach|connection|error sending request|timed out/i.test(text);
  return (
    <Alert variant="destructive" className="mb-6">
      <AlertCircle />
      <AlertTitle>{offline ? 'Anukri cannot reach Ollama' : 'The answer could not be made'}</AlertTitle>
      <AlertDescription>
        {offline && <p>Ollama is the program that runs the models. Start it, then ask again.</p>}
        <p className={offline ? 'font-mono text-xs break-all' : 'break-words'}>{text}</p>
        <div className="mt-1 flex gap-2">
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RotateCcw />
              Ask again
            </Button>
          )}
          {offline && (
            <Button size="sm" variant="ghost" onClick={() => useUiStore.getState().openSettings('models')}>
              Change the address
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}

interface AssistantMessageGroupProps {
  messages: Message[];
  streamingContent?: string;
  /** What the run is doing, while it works on this answer. */
  activity?: string;
  onCopy?: (content: string) => void;
  onRegenerate?: () => void;
  onFork?: (id: string) => void;
  isLast?: boolean;
  variantIndex?: number;
  totalVariants?: number;
  onSwitchVariant?: (direction: 'prev' | 'next') => void;
  messageIndex?: number;
  /** The run that wrote these messages, when the chat knows it. */
  run?: RunRow;
}

export function AssistantMessageGroup({
  messages,
  streamingContent,
  activity,
  onCopy,
  onRegenerate,
  onFork,
  isLast,
  variantIndex,
  totalVariants,
  onSwitchVariant,
  messageIndex,
  run,
}: AssistantMessageGroupProps) {
  const [copied, setCopied] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(false);

  // The steps before the answer: thoughts, tool calls and their results.
  const events: any[] = [];
  let finalContent = '';
  let finalMessage: Message | null = null;

  (messages ?? []).forEach((msg) => {
    if (msg.role === 'tool') {
      const anyMsg = msg as any;
      const parentCall = events.find((e) => e.type === 'tool_call' && e.calls.some((tc: any) => tc.id === msg.tool_call_id));
      if (parentCall) {
        parentCall.results.push({ content: msg.content, tool_call_id: msg.tool_call_id, name: anyMsg.name });
      } else {
        events.push({ type: 'tool_result', content: msg.content, id: msg.id, name: anyMsg.name || msg.tool_call_id });
      }
    } else if (msg.role === 'assistant') {
      const { thinking, content } = parseThinking(msg.content);
      if (thinking) events.push({ type: 'thought', content: thinking, id: msg.id + '-think' });
      let toolCalls = [];
      try {
        if (msg.tool_calls) toolCalls = JSON.parse(msg.tool_calls);
      } catch {
        toolCalls = [];
      }
      if (toolCalls.length > 0) events.push({ type: 'tool_call', calls: toolCalls, id: msg.id + '-calls', results: [] });
      if (content) {
        finalContent = content;
        finalMessage = msg;
      }
    }
  });

  let isStreamThinking = false;
  let isWriting = false;
  if (streamingContent !== undefined) {
    const { thinking: streamThink, content: streamContent, isThinking } = parseThinking(streamingContent);
    isStreamThinking = isThinking;
    if (streamThink) {
      events.push({ type: 'thought', content: streamThink + (isThinking ? ' █' : ''), id: 'stream-think' });
    }
    if (streamContent) finalContent = streamContent;
    isWriting = !!streamContent;
  }

  // Open the steps while the model is thinking, so the work is visible.
  useEffect(() => {
    if (isStreamThinking) setTimelineExpanded(true);
  }, [isStreamThinking]);

  // And close them when the answer is done: from then on the answer is what
  // matters, and the steps are one click away.
  const streaming = streamingContent !== undefined;
  useEffect(() => {
    if (!streaming) setTimelineExpanded(false);
  }, [streaming]);

  // After every hook, so the hooks run in the same order on every render.
  if ((!messages || messages.length === 0) && streamingContent === undefined) return null;

  if (finalMessage && isError(finalContent)) {
    return <ErrorNote text={finalContent.slice('Error: '.length)} onRetry={isLast ? onRegenerate : undefined} />;
  }

  const working = streamingContent !== undefined;
  let timelineTitle = 'Steps';
  const firstThought = events.find((e) => e.type === 'thought');
  if (firstThought?.content) {
    const firstLine = firstThought.content.split('\n')[0].replace(/<[^>]*>?/gm, '').trim();
    if (firstLine) timelineTitle = firstLine.length > 60 ? firstLine.substring(0, 60) + '...' : firstLine;
  }

  const handleCopy = async () => {
    await navigator.clipboard.writeText(finalContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onCopy?.(finalContent);
  };

  // Old answers made files with `create_file`; new ones write drafts.
  const files = madeFiles(events);
  const writes = draftWrites(events);
  // Each saved step carries every source so far, so the last one has them all.
  const sources = parseSources([...messages].reverse().find((m) => m.sources)?.sources);

  return (
    <div className="group mb-6">
      {events.length > 0 && (
        <Collapsible open={timelineExpanded} onOpenChange={setTimelineExpanded} className="mb-4">
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              className="group/steps -ml-1.5 h-8 max-w-full justify-start gap-2 px-1.5 has-[>svg]:px-1.5 text-sm font-medium text-muted-foreground"
            >
              <ChevronRight className="transition-transform group-data-[state=open]/steps:rotate-90" />
              <span className="truncate">{timelineTitle}</span>
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3 ml-2 flex flex-col gap-4 border-l pl-4">
            {events.map((ev, idx) => (
              <div key={ev.id || idx} className="relative">
                {ev.type !== 'tool_result' && (
                  <span className="absolute top-1 -left-[25px] rounded-full bg-background p-0.5">
                    {ev.type === 'thought' && <Clock className="size-4 text-muted-foreground" />}
                    {ev.type === 'tool_call' && <Wrench className="size-4 text-warning" />}
                  </span>
                )}
                <div className="pl-2 text-sm">
                  {ev.type === 'thought' && <ThoughtNode content={ev.content} />}
                  {ev.type === 'tool_call' && <ToolCallNode calls={ev.calls} results={ev.results} />}
                  {ev.type === 'tool_result' && <ToolResultCard content={ev.content} name={ev.name} />}
                </div>
              </div>
            ))}
            {finalContent && !working && (
              <div className="relative mt-2">
                <span className="absolute top-1 -left-[25px] rounded-full bg-background p-0.5">
                  <CircleCheck className="size-4 text-success" />
                </span>
                <p className="pt-0.5 pl-2 text-sm font-medium">Done</p>
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}

      {finalContent ? (
        <div className="prose prose-sm mt-2 max-w-none text-foreground">
          <MarkdownRenderer
            content={finalContent}
            messageId={finalMessage ? (finalMessage as Message).id : `stream-idx-${messageIndex}`}
            sources={streamingContent === undefined ? sources : null}
          />
        </div>
      ) : null}

      {working && (
        <Working activity={isWriting && activity === 'Thinking' ? 'Writing' : (activity ?? 'Working')} first={events.length === 0 && !finalContent} />
      )}

      {writes.map((w) => (
        <DraftCard key={`${w.draftId}-${w.version}`} write={w} />
      ))}

      {files.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {files.map((f) => (
            <FileCard key={f.id} file={f} />
          ))}
        </div>
      )}

      {/* What the run did, under the answer it produced. Always shown, not on
          hover: "stopped at the step limit" changes how the answer should be
          read, so it must not be something a person has to go looking for. */}
      {run && <RunDetails run={run} />}

      {finalMessage && !working && (
        // Always on screen: Save under an older answer was found only by
        // people whose pointer happened to be over it (T9.29).
        <div className="mt-2 -ml-2 flex items-center justify-between">
          <div className="flex items-center gap-0.5">
            <ActionButton label={copied ? 'Copied' : 'Copy'} onClick={handleCopy}>
              {copied ? <Check /> : <Copy />}
            </ActionButton>
            <SaveAnswerMenu markdown={withSourceList(finalContent, sources)} />
            <RememberButton messageId={(finalMessage as Message).id} />
            {isLast && onRegenerate && (
              <ActionButton label="Answer again" onClick={onRegenerate}>
                <RotateCcw />
              </ActionButton>
            )}
            {onFork && (
              // Up to the last message of the answer: the first one is only a
              // call to a tool when a tool was used, and the answer was lost.
              <ActionButton label="Fork from here" onClick={() => onFork((finalMessage as Message).id)}>
                <GitBranch />
              </ActionButton>
            )}
            {totalVariants !== undefined && totalVariants > 1 && variantIndex !== undefined && (
              <VariantSwitch index={variantIndex} total={totalVariants} onSwitch={onSwitchVariant} />
            )}
          </div>
          <span className="font-mono text-[10px] text-muted-foreground select-none">
            {timeOf((finalMessage as Message).created_at)}
          </span>
        </div>
      )}
    </div>
  );
}
