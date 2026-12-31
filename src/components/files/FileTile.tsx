import { useEffect, useState, type ReactNode } from 'react';
import { Image as ImageIcon, Play } from '@/components/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { coverUrl, lookAt, pictureUrl, type FileLook } from '@/services/files';
import { kindOfFile, shapeOf } from '@/services/fileText';
import { describeDocument, isRecording } from '@/services/documents';
import { useListening } from '@/stores/voiceStore';
import { frontFileKey, useUiStore } from '@/stores/uiStore';
import type { Attachment } from '@/types';
import { cn } from '@/utils';

const LIFT = 'transition-[translate,rotate,scale,box-shadow] duration-200 ease-(--ease-settle)';

/** The url a promise gives, null until then, and false when there is none. */
function useUrl(make: (id: string) => Promise<string>, id: string | null): string | null | false {
  const [url, setUrl] = useState<string | null | false>(null);
  useEffect(() => {
    if (id === null) return;
    let live = true;
    make(id).then((u) => live && setUrl(u), () => live && setUrl(false));
    return () => {
      live = false;
    };
    // `make` is always one of the functions of services/files.ts.
  }, [id]);
  return url;
}

/** A picture, whole and in its own shape, like a print on the desk. */
function Print({ file, group, room }: { file: Attachment; group: Attachment[]; room: 'one' | 'many' | 'box' }) {
  const src = useUrl(pictureUrl, file.objectId);
  const [size, setSize] = useState(file.width && file.height ? { w: file.width, h: file.height } : null);
  const most = room === 'one' ? { w: 384, h: 320 } : { w: 288, h: 160 };
  const scale = size ? Math.min(1, most.w / size.w, most.h / size.h) : 1;
  return (
    <button
      type="button"
      data-slot="file"
      disabled={src === false}
      onClick={() => useUiStore.getState().openPictures(group, group.indexOf(file))}
      aria-label={src === false ? `${file.name} was deleted` : `Look at ${file.name}`}
      title={file.name}
      style={room === 'box' ? undefined : size ? { width: size.w * scale, aspectRatio: `${size.w} / ${size.h}` } : undefined}
      className={cn(
        'block max-w-full cursor-zoom-in disabled:cursor-default overflow-hidden border bg-muted shadow-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        room === 'box' ? 'size-16 rounded-xl' : 'rounded-2xl hover:-translate-y-0.5 hover:shadow-md',
        LIFT,
        room !== 'box' && !size && 'size-40',
      )}
    >
      {src ? (
        <img
          src={src}
          alt={file.name}
          className="size-full object-cover"
          onLoad={(e) => !size && setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        />
      ) : src === false ? (
        // An old message can hold a picture that was deleted since.
        <span className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-xs text-muted-foreground">
          <ImageIcon className="size-4" />
          {room !== 'box' && 'Deleted'}
        </span>
      ) : (
        <Skeleton className="flex size-full items-center justify-center rounded-none">
          <ImageIcon className="size-4 text-muted-foreground" />
        </Skeleton>
      )}
    </button>
  );
}

/** A small sheet with the real first page, or the first words. */
function Sheet({ file, start, small }: { file: Attachment; start: string; small?: boolean }) {
  const pages = shapeOf(file.name) === 'pages';
  const cover = useUrl(coverUrl, pages ? file.objectId : null);
  const mono = ['code', 'table'].includes(shapeOf(file.name));
  return (
    <span
      aria-hidden
      className={cn(
        'on-paper relative block shrink-0 -rotate-3 overflow-hidden rounded-[5px] border border-black/10 bg-paper text-paper-foreground shadow-sm group-hover/file:-translate-y-0.5 group-hover/file:rotate-0 dark:brightness-90',
        small ? 'h-12 w-9' : 'h-[4.5rem] w-14',
        LIFT,
      )}
    >
      {cover ? (
        <img src={cover} alt="" className="size-full bg-white object-cover object-top" />
      ) : (
        // Written at a size that can be read, then made small.
        <span
          className={cn(
            'absolute top-0 left-0 block h-[500%] w-[500%] origin-top-left scale-20 p-6 text-[13px] leading-normal break-words whitespace-pre-wrap opacity-80',
            mono ? 'font-mono' : 'font-document',
          )}
        >
          {start.replace(/^#+ /gm, '')}
        </span>
      )}
    </span>
  );
}

/** What stands for a recording: the picture of the video, or a round button. */
function Reel({ file, small }: { file: Attachment; small?: boolean }) {
  const button = (
    <span className={cn('relative flex items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm group-hover/file:scale-108', small ? 'size-7' : 'size-9', LIFT)}>
      <Play className={cn('fill-current', small ? 'size-3.5' : 'size-4')} />
    </span>
  );
  if (!file.picture) return <span className={cn('flex shrink-0 items-center justify-center', small ? 'size-12' : 'h-[4.5rem] w-14')}>{button}</span>;
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border', small ? 'h-12 w-16' : 'h-[4.5rem] w-24')}>
      <img src={file.picture} alt="" className="absolute inset-0 size-full object-cover" />
      {button}
    </span>
  );
}

function Card({ file, status, small }: { file: Attachment; status?: 'reading' | 'failed'; small?: boolean }) {
  const [look, setLook] = useState<FileLook | null>(null);
  const listening = useListening(file.objectId);
  const recording = isRecording(file.name);
  const isOpen = useUiStore((s) => frontFileKey(s) === file.objectId);
  useEffect(() => {
    if (status || file.type !== 'document') return;
    let live = true;
    // An old message can hold a file that was deleted since: its name stays.
    lookAt(file.objectId).then((l) => live && setLook(l), () => {});
    return () => {
      live = false;
    };
  }, [file, status]);

  let line: ReactNode = kindOfFile(file.name);
  if (status === 'reading') {
    line = (
      <span role="status" className="flex items-center gap-1.5 tabular-nums">
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">{recording ? listening : 'Reading'}</span>
      </span>
    );
  } else if (status === 'failed') line = <span className="text-destructive">Could not be read</span>;
  // "3 minutes of speech" says that it is a recording.
  else if (look?.status === 'ready') line = recording ? describeDocument(look) : `${kindOfFile(file.name)} · ${describeDocument(look)}`;

  return (
    <button
      type="button"
      data-slot="file"
      onClick={() => useUiStore.getState().openFile(file)}
      aria-label={`Open ${file.name}`}
      title={file.name}
      className={cn(
        'group/file flex max-w-full cursor-pointer items-center gap-3.5 border bg-card text-left shadow-xs outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50',
        small ? 'w-56 rounded-xl p-2 pr-3' : 'w-68 rounded-2xl p-3 pr-4',
        status === 'failed' && 'border-destructive/50',
        isOpen && 'border-primary ring-1 ring-primary/20',
      )}
    >
      {recording ? <Reel file={file} small={small} /> : <Sheet file={file} start={look?.start ?? ''} small={small} />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('leading-snug font-medium', small ? 'truncate text-xs' : 'line-clamp-2 text-sm break-words')}>{file.name}</span>
        <span className="truncate text-xs text-muted-foreground">{line}</span>
      </span>
    </button>
  );
}

/** One attached file: a picture, a sheet or a recording. A click opens it. */
export function FileTile({ file, group = [file], room, status }: {
  file: Attachment;
  /** The pictures it stands with, to go through them. */
  group?: Attachment[];
  /** `box`: in the message box, where it is not sent yet. */
  room: 'one' | 'many' | 'box';
  status?: 'reading' | 'failed';
}) {
  return file.type === 'image' ? <Print file={file} group={group} room={room} /> : <Card file={file} status={status} small={room === 'box'} />;
}

/** The files of a message, on their own above its words. */
export function MessageFiles({ files }: { files: Attachment[] }) {
  const pictures = files.filter((f) => f.type === 'image');
  const others = files.filter((f) => f.type !== 'image');
  return (
    <>
      {[pictures, others].map(
        (some, i) =>
          some.length > 0 && (
            <div key={i} className="flex max-w-full flex-wrap justify-end gap-2">
              {some.map((f) => (
                <FileTile key={f.id} file={f} group={pictures} room={some.length === 1 ? 'one' : 'many'} />
              ))}
            </div>
          ),
      )}
    </>
  );
}
