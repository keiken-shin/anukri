import { useEffect, useRef, useState } from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { toast } from 'sonner';
import { Check, ChevronLeft, ChevronRight, Copy, Download, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { savePictureAs } from '@/components/chat/SaveAnswerMenu';
import { pictureUrl, readFileBytes } from '@/services/files';
import { extOf } from '@/services/fileText';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';

/** Other programs take only a PNG from the clipboard. */
async function asPng(objectId: string): Promise<Blob> {
  const picture = await createImageBitmap(new Blob([await readFileBytes(objectId)]));
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  return new Promise((yes, no) => canvas.toBlob((b) => (b ? yes(b) : no(new Error('The picture could not be drawn.'))), 'image/png'));
}

/** An attached picture, large, over the whole window. */
export function PictureView() {
  const open = useUiStore((s) => s.pictures);
  const show = useUiStore((s) => s.openPictures);
  const close = useUiStore((s) => s.closePictures);
  const file = open?.files[open.at];
  const [src, setSrc] = useState<string | null>(null);
  const [whole, setWhole] = useState(true);
  const [copied, setCopied] = useState(false);
  const cameFrom = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setSrc(null);
    setWhole(true);
    setCopied(false);
    if (!file) return;
    let live = true;
    pictureUrl(file.objectId).then(
      (u) => live && setSrc(u),
      (e) => {
        if (!live) return;
        close();
        toast.error('Could not open the picture', { description: String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [file, close]);

  if (!open || !file) return null;
  const many = open.files.length > 1;
  const step = (by: number) => show(open.files, (open.at + by + open.files.length) % open.files.length);

  const copy = async () => {
    try {
      // The picture is given as a promise, or the click is too long ago.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(file.objectId) })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      toast.error('Could not copy the picture', { description: String(e) });
    }
  };
  // The file as it came, not a copy drawn again.
  const save = async () =>
    savePictureAs(new Blob([await readFileBytes(file.objectId)]), file.name.replace(/\.[^.]+$/, ''), extOf(file.name) || 'png').catch((e) =>
      toast.error('Could not save the picture', { description: String(e) }),
    );
  const soft = 'text-white/80 hover:bg-white/10 hover:text-white dark:hover:bg-white/10';

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-in bg-black/75 backdrop-blur-sm fade-in-0 duration-200" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // The arrows work at once, and no button looks chosen.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cameFrom.current = document.activeElement as HTMLElement | null;
            (e.currentTarget as HTMLElement).focus();
          }}
          // Back to the picture that was clicked. Radix knows only its own trigger.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            cameFrom.current?.focus();
          }}
          className="fixed inset-0 z-50 flex flex-col outline-none"
          onKeyDown={(e) => {
            if (many && e.key === 'ArrowRight') step(1);
            if (many && e.key === 'ArrowLeft') step(-1);
          }}
        >
          <div className="flex shrink-0 items-center gap-1 px-4 py-3">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-sm font-medium text-white">
              {file.name}
              {many && (
                <span className="ml-3 font-normal text-white/60 tabular-nums">
                  {open.at + 1} of {open.files.length}
                </span>
              )}
            </DialogPrimitive.Title>
            <Button variant="ghost" size="sm" className={soft} onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button variant="ghost" size="sm" className={soft} onClick={() => void save()}>
              <Download />
              Save as
            </Button>
            <Button variant="ghost" size="icon-sm" className={soft} onClick={close} aria-label="Close" title="Close (Esc)">
              <X />
            </Button>
          </div>
          {/* A click beside the picture closes it, a click on it goes closer. */}
          <div className={cn('relative min-h-0 flex-1 px-16 pb-8', whole ? 'overflow-hidden' : 'overflow-auto')} onClick={(e) => e.target === e.currentTarget && close()}>
            <div className={cn('flex items-center justify-center', whole ? 'size-full' : 'min-h-full w-max min-w-full')} onClick={(e) => e.target === e.currentTarget && close()}>
              {src && (
                <img
                  key={file.id}
                  src={src}
                  alt={file.name}
                  onClick={() => setWhole(!whole)}
                  title={whole ? 'Click for its full size' : 'Click to see all of it'}
                  className={cn(
                    'animate-in rounded-lg shadow-2xl fade-in-0 zoom-in-98 duration-200',
                    whole ? 'max-h-full max-w-full cursor-zoom-in object-contain' : 'max-w-none cursor-zoom-out',
                  )}
                />
              )}
            </div>
          </div>
          {many &&
            ([-1, 1] as const).map((by) => (
              <Button
                key={by}
                variant="ghost"
                size="icon"
                className={cn('absolute top-1/2 size-11 -translate-y-1/2 rounded-full bg-black/30', soft, by < 0 ? 'left-3' : 'right-3')}
                onClick={() => step(by)}
                aria-label={by < 0 ? 'The picture before this one' : 'The next picture'}
              >
                {by < 0 ? <ChevronLeft /> : <ChevronRight />}
              </Button>
            ))}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
