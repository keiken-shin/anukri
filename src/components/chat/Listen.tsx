import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Play } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

/**
 * Hear the proof: a source from a recording plays from the moment its words
 * were said. The sound is read only when someone asks for it.
 */
export function Listen({ objectId, from }: { objectId: string; from: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const play = async () => {
    if (audio.current) {
      audio.current.currentTime = from;
      void audio.current.play();
      return;
    }
    setLoading(true);
    try {
      const bytes = await invoke<ArrayBuffer>('read_object_bytes', { id: objectId });
      setUrl(URL.createObjectURL(new Blob([bytes], { type: 'audio/mp4' })));
    } catch (e) {
      toast.error('Could not play the recording', { description: String(e) });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2">
      <Button variant="outline" size="sm" className="self-start" onClick={() => void play()} disabled={loading}>
        {loading ? <Spinner /> : <Play />}
        Play from {clock(from)}
      </Button>
      {url && (
        <audio
          ref={audio}
          src={url}
          controls
          autoPlay
          className="h-9 w-full"
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = from;
          }}
        />
      )}
    </div>
  );
}

/** "1:07", or "1:02:07" from an hour on (`clock` in core/voice.rs). */
export function clock(secs: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
