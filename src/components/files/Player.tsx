import { useEffect, useState, type RefObject } from 'react';
import { Pause, Play } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { clock } from '@/services/fileText';

/** Plays a recording. The parent holds `audio`, so a click on a line can jump there. */
export function Player({ src, audio, from = 0, autoPlay, onTime }: {
  src: string;
  audio: RefObject<HTMLAudioElement | null>;
  /** Where it starts, in seconds. */
  from?: number;
  autoPlay?: boolean;
  onTime?: (secs: number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(from);
  const [length, setLength] = useState(0);
  const move = (secs: number) => {
    setAt(secs);
    onTime?.(secs);
  };
  // The sound stops with the panel it is in.
  useEffect(() => () => audio.current?.pause(), [audio]);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <Button
        size="icon"
        className="size-10 shrink-0 rounded-full"
        onClick={() => void (playing ? audio.current?.pause() : audio.current?.play())}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
      </Button>
      <Slider
        aria-label="Place in the recording"
        aria-valuetext={clock(Math.floor(at))}
        value={[Math.min(at, length || at)]}
        max={Math.max(length, 0.1)}
        step={0.1}
        onValueChange={([v]) => {
          if (audio.current) audio.current.currentTime = v;
          move(v);
        }}
      />
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {clock(Math.floor(at))} / {clock(Math.floor(length))}
      </span>
      <audio
        ref={audio}
        src={src}
        autoPlay={autoPlay}
        onLoadedMetadata={(e) => {
          setLength(e.currentTarget.duration);
          e.currentTarget.currentTime = from;
        }}
        onTimeUpdate={(e) => move(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
    </div>
  );
}
