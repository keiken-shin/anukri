import { useState } from 'react';
import { AlertCircle, Copy, Play, RotateCcw, Check, GitBranch } from '@/components/icons';
import { answerOf } from '@/utils/answer';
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
import { Steps } from './Steps';
import { Working } from './Working';
import { RunNotice } from './RunNotice';
import type { Work } from '@/services/work';

/**
 * An answer that failed: what to do, then the reason for whoever needs it. With
 * work done before it, the button goes on from there and does not start again.
 */
function ErrorNote({ text, onRetry, onKeepGoing }: { text: string; onRetry?: () => void; onKeepGoing?: () => void }) {
  const offline = /could not reach|connection|error sending request|timed out/i.test(text);
  return (
    <Alert variant="destructive" className="mb-6">
      <AlertCircle />
      <AlertTitle>{offline ? 'Anukri cannot reach your models' : 'The answer could not be made'}</AlertTitle>
      <AlertDescription>
        {offline && <p>Start the program that runs them, such as Ollama or LM Studio, then {onKeepGoing ? 'go on' : 'ask again'}.</p>}
        {onKeepGoing && <p>What Anukri did so far is saved.</p>}
        <p className={offline ? 'font-mono text-xs break-all' : 'break-words'}>{text}</p>
        <div className="mt-1 flex gap-2">
          {(onKeepGoing ?? onRetry) && (
            <Button size="sm" variant="outline" onClick={onKeepGoing ?? onRetry}>
              {onKeepGoing ? <Play /> : <RotateCcw />}
              {onKeepGoing ? 'Keep going' : 'Ask again'}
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
  /** What the chat found out and read. */
  work?: Work;
  onKeepGoing?: () => void;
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
  work,
  onKeepGoing,
}: AssistantMessageGroupProps) {
  const [copied, setCopied] = useState(false);

  const { events, finalContent, finalMessage, isStreamThinking, isWriting } = answerOf(messages ?? [], streamingContent);

  // A step carries what is new and what it points to. The answer, which is the
  // last one, has them all.
  const sourcesJson = [...(messages ?? [])].reverse().find((m) => m.sources)?.sources;
  const check = useSourceCheck(streamingContent === undefined ? finalContent : '', sourcesJson);

  if ((!messages || messages.length === 0) && streamingContent === undefined) return null;

  const working = streamingContent !== undefined;
  const runId = messages?.find((m) => m.run_id)?.run_id;
  const notes = work?.notes.filter((n) => runId && n.run_id === runId).map((n) => n.text);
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

  const failed = !!finalMessage && isError(finalContent);
  const steps = events.length > 0 && (
    <Steps
      events={events}
      working={working}
      thinking={isStreamThinking}
      writing={isWriting}
      notes={notes}
      time={run && run.status !== 'running' ? runTime(run) : undefined}
    >
      {run && (failed || !runInView) && <RunDetails run={run} inSteps />}
    </Steps>
  );

  if (failed) {
    const worked = events.some((e) => e.type === 'tool_call');
    return (
      <>
        {steps && <div className="mb-3">{steps}</div>}
        <ErrorNote
          text={finalContent.slice('Error: '.length)}
          onRetry={isLast ? onRegenerate : undefined}
          onKeepGoing={isLast && worked ? onKeepGoing : undefined}
        />
      </>
    );
  }

  return (
    <div role="article" aria-label="Anukri" className="group mb-6">
      {steps}

      {finalContent ? (
        <div className="prose prose-sm mt-2 max-w-none text-foreground">
          <MarkdownRenderer
            content={finalContent}
            messageId={finalMessage ? finalMessage.id : `stream-idx-${messageIndex}`}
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
      {run && isLast && work && onKeepGoing && <RunNotice key={run.id} run={run} work={work} onKeepGoing={onKeepGoing} />}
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
            <RememberButton messageId={finalMessage.id} />
            {isLast && onRegenerate && (
              <ActionButton label="Answer again" onClick={onRegenerate}>
                <RotateCcw />
              </ActionButton>
            )}
            {onFork && (
              // Up to the last message of the answer: the first one is only a
              // call to a tool when a tool was used, and the answer was lost.
              <ActionButton label="Fork from here" onClick={() => onFork(finalMessage.id)}>
                <GitBranch />
              </ActionButton>
            )}
            {totalVariants !== undefined && totalVariants > 1 && variantIndex !== undefined && (
              <VariantSwitch index={variantIndex} total={totalVariants} onSwitch={onSwitchVariant} />
            )}
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums select-none">
            {timeOf(finalMessage.created_at)}
          </span>
        </div>
      )}
    </div>
  );
}
