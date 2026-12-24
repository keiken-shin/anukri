import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Play } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Player } from '@/components/files/Player';
import { clock } from '@/services/fileText';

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
      {url && <Player src={url} audio={audio} from={from} autoPlay />}
    </div>
  );
}
