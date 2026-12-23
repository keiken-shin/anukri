import { Check } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils';
import { describeDocument, isRecording, type DocumentInfo } from '@/services/documents';
import { useListening } from '@/stores/voiceStore';

/**
 * T7.6 `ReadState`, which answers need 7 of the design brief: the reader
 * could not tell when a document had finished being read and was ready.
 *
 * The three states have been in the database since R1, and both document
 * lists already drew them - but a document that was ready said only
 * "5 pages", and a page count is not an answer to "can I ask about this
 * yet?". It now says so in words, so the moment it flips is plain.
 *
 * One component for both lists, because the words must not drift apart:
 * a file in a work area and the same file in a linked folder are the same
 * thing to the person reading.
 */
export function ReadState({
  doc,
  size,
  onRetry,
  className,
}: {
  doc?: DocumentInfo;
  /** Bytes on disk. Left out where the list does not show it. */
  size?: number;
  onRetry?: () => void;
  className?: string;
}) {
  const listening = useListening(doc?.object_id ?? '');
  // Of a recording only the sound is kept, so the size of the file says nothing.
  const kb = size === undefined || (doc && isRecording(doc.name)) ? null : `${(size / 1024).toFixed(1)} KB`;

  if (!doc) return <span className={className}>{kb}</span>;

  if (doc.status === 'reading') {
    return (
      <span className={cn('inline-flex items-center gap-1.5', className)} role="status">
        <Spinner className="size-3" />
        {isRecording(doc.name) ? listening : 'Reading'}
      </span>
    );
  }

  if (doc.status === 'failed') {
    return (
      <span className={cn('text-destructive', className)} role="alert">
        {doc.error || 'Could not be read.'}
        {onRetry && (
          <>
            {' '}
            <Button variant="link" size="sm" onClick={onRetry} className="h-auto p-0 text-xs text-destructive">
              Try again
            </Button>
          </>
        )}
      </span>
    );
  }

  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <Check className="size-3 shrink-0 text-success" aria-hidden />
      {[`Ready to ask about`, describeDocument(doc), kb].filter(Boolean).join(' · ')}
    </span>
  );
}
