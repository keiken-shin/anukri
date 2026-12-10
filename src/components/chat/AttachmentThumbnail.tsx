import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FileText, Image as ImageIcon, Loader2 } from 'lucide-react';
import { cn } from '@/utils';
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
        <div className={cn("h-16 w-16 bg-zinc-200 rounded-md animate-pulse flex items-center justify-center", fallbackClassName)}>
          <ImageIcon className="h-4 w-4 text-zinc-400" />
        </div>
      );
    }
    // Simple way to handle different image types - assuming JPEG/PNG
    const src = base64.startsWith('iVBORw') ? `data:image/png;base64,${base64}` : `data:image/jpeg;base64,${base64}`;
    return (
      <img
        src={src}
        alt={attachment.name}
        className={cn("h-16 w-16 object-cover rounded-md border border-zinc-200", className)}
        title={attachment.name}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1 bg-white border rounded-md text-xs text-zinc-700 h-8 max-w-[220px]",
        status === 'failed' ? "border-red-300" : "border-zinc-200"
      )}
      title={attachment.name}
    >
      {status === 'reading' ? (
        <Loader2 className="h-3 w-3 text-zinc-400 shrink-0 animate-spin" aria-hidden />
      ) : (
        <FileText className={cn("h-3 w-3 shrink-0", status === 'failed' ? "text-red-500" : "text-zinc-400")} aria-hidden />
      )}
      <span className="truncate">{attachment.name}</span>
      {status === 'reading' && <span className="text-zinc-400 shrink-0">Reading…</span>}
    </div>
  );
}
