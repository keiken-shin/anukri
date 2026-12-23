import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FileText, Image as ImageIcon, SoundIcon } from '@/components/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils';
import { isRecording } from '@/services/documents';
import { useListening } from '@/stores/voiceStore';
import type { Attachment } from '@/types';

interface AttachmentThumbnailProps {
  attachment: Attachment;
  className?: string;
  fallbackClassName?: string;
  /** For a document still being read, or one that could not be. */
  status?: 'reading' | 'failed';
}

export function AttachmentThumbnail({ attachment, className, fallbackClassName, status }: AttachmentThumbnailProps) {
  const [base64, setBase64] = useState<string | null>(null);
  const listening = useListening(attachment.objectId);
  const recording = isRecording(attachment.name);
  const FileIcon = recording ? SoundIcon : FileText;

  useEffect(() => {
    if (attachment.type === 'image') {
      invoke<string>('read_object_base64', { id: attachment.objectId })
        .then(setBase64)
        .catch((e) => console.error('Failed to load image thumbnail', e));
    }
  }, [attachment]);

  if (attachment.type === 'image') {
    if (!base64) {
      return (
        <Skeleton className={cn("flex size-16 items-center justify-center", fallbackClassName)}>
          <ImageIcon className="size-4 text-muted-foreground" />
        </Skeleton>
      );
    }
    // Simple way to handle different image types - assuming JPEG/PNG
    const src = base64.startsWith('iVBORw') ? `data:image/png;base64,${base64}` : `data:image/jpeg;base64,${base64}`;
    return (
      <img
        src={src}
        alt={attachment.name}
        className={cn("h-16 w-16 object-cover rounded-md border", className)}
        title={attachment.name}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1 bg-card border rounded-md text-xs text-foreground/80 h-8",
        status === 'reading' && recording ? 'max-w-[300px]' : 'max-w-[220px]',
        status === 'failed' && "border-destructive/50"
      )}
      title={attachment.name}
    >
      {status === 'reading' ? (
        <Spinner className="size-3 shrink-0 text-muted-foreground" />
      ) : (
        <FileIcon className={cn("h-3 w-3 shrink-0", status === 'failed' ? "text-destructive" : "text-muted-foreground")} aria-hidden />
      )}
      <span className="truncate">{attachment.name}</span>
      {status === 'reading' && <span className="shrink-0 text-muted-foreground tabular-nums">{recording ? listening : 'Reading'}</span>}
    </div>
  );
}
