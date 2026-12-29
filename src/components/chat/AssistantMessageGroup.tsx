import { useState } from 'react';
import { AlertCircle, Copy, RotateCcw, Check, GitBranch } from '@/components/icons';
import { parseThinking } from '@/utils';
import { isError } from '@/services/history';
import { useUiStore } from '@/stores/uiStore';
import type { Message } from '@/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ActionButton, RememberButton, MarkdownRenderer, VariantSwitch, timeOf } from './MessageBubbles';
import { SaveAnswerMenu } from './SaveAnswerMenu';
import { FileCard, madeFiles } from './FileCard';
import { DraftCard } from '@/components/drafts/DraftCard';
import { draftWrites } from '@/components/drafts/writes';
import { parseSources, withSourceList } from './Citations';
import { SourceCheck, useSourceCheck } from './SourceCheck';
import { RunDetails, RunNotes, needsLook, runTime, type RunRow } from './RunDetails';
import { Steps, type StepEvent } from './Steps';
import { Working } from './Working';

/** An answer that failed: what to do, then the reason for whoever needs it. */
function ErrorNote({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const offline = /could not reach|connection|error sending request|timed out/i.test(text);
  return (
    <Alert variant="destructive" className="mb-6">
      <AlertCircle />
      <AlertTitle>{offline ? 'Anukri cannot reach your models' : 'The answer could not be made'}</AlertTitle>
      <AlertDescription>
        {offline && <p>Start the program that runs them, such as Ollama or LM Studio, then ask again.</p>}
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

  // The steps before the answer: thoughts, tool calls and their results.
  const events: StepEvent[] = [];
  let finalContent = '';
  let finalMessage: Message | null = null;

  (messages ?? []).forEach((msg) => {
    if (msg.role === 'tool') {
      const anyMsg = msg as any;
      // The newest one: a server without ids for its calls leaves both empty.
      const parentCall = [...events].reverse().find((e): e is Extract<StepEvent, { type: 'tool_call' }> => e.type === 'tool_call' && e.calls.some((tc: any) => (tc.id ?? null) === (msg.tool_call_id ?? null)));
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
      events.push({ type: 'thought', content: streamThink, id: 'stream-think', live: isThinking });
    }
    if (streamContent) finalContent = streamContent;
    isWriting = !!streamContent;
  }

  // Each saved step carries every source so far, so the last one has them all.
  const sourcesJson = [...(messages ?? [])].reverse().find((m) => m.sources)?.sources;
  const check = useSourceCheck(streamingContent === undefined ? finalContent : '', sourcesJson);

  if ((!messages || messages.length === 0) && streamingContent === undefined) return null;

  if (finalMessage && isError(finalContent)) {
    return <ErrorNote text={finalContent.slice('Error: '.length)} onRetry={isLast ? onRegenerate : undefined} />;
  }

  const working = streamingContent !== undefined;
  const runInView = !!run && (events.length === 0 || needsLook(run));
  const handleCopy = async () => {
    await navigator.clipboard.writeText(finalContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onCopy?.(finalContent);
  };

  // Old answers made files with `create_file`; new ones write drafts.
  const files = madeFiles(events);
  const writes = draftWrites(events);
  const sources = parseSources(sourcesJson);

  return (
    <div role="article" aria-label="Anukri" className="group mb-6">
      {events.length > 0 && (
        <Steps
          events={events}
          working={working}
          thinking={isStreamThinking}
          time={run && run.status !== 'running' ? runTime(run) : undefined}
        >
          {run && !runInView && <RunDetails run={run} inSteps />}
        </Steps>
      )}

      {finalContent ? (
        <div className="prose prose-sm mt-2 max-w-none text-foreground">
          <MarkdownRenderer
            content={finalContent}
            messageId={finalMessage ? (finalMessage as Message).id : `stream-idx-${messageIndex}`}
            sources={streamingContent === undefined ? sources : null}
            doubts={check?.doubts}
          />
        </div>
      ) : null}

      <SourceCheck check={check} />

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

      {/* A run that went as it should is the last of the steps. One that did
          not stays under its answer: "stopped at the step limit" changes how
          the answer should be read, so nobody has to go looking for it. */}
      {run && runInView && <RunDetails run={run} />}
      {run && <RunNotes run={run} />}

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
          <span className="text-[11px] text-muted-foreground tabular-nums select-none">
            {timeOf((finalMessage as Message).created_at)}
          </span>
        </div>
      )}
    </div>
  );
}
