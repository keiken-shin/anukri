import { useEffect } from 'react';
import { AlertCircle, SoundIcon } from '@/components/icons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { useConfirmStore } from '@/stores/confirmStore';
import { useVoiceStore, type VoicePack } from '@/stores/voiceStore';
import { inSize } from '@/utils';
import { toast } from 'sonner';

function Coming({ pack }: { pack: VoicePack }) {
  const all = pack.got >= pack.size;
  return (
    <div className="space-y-2">
      <Progress value={(pack.got / pack.size) * 100} aria-label="Getting the voice pack" />
      <p className="text-xs text-muted-foreground tabular-nums" role="status">
        {all ? 'Almost done. Anukri checks it and unpacks it.' : `${inSize(pack.got)} of ${inSize(pack.size)}`}
      </p>
    </div>
  );
}

function Failed({ error }: { error: string }) {
  return (
    <Alert variant="destructive" className="py-2.5">
      <AlertCircle />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}

/** Asks for the voice pack the first time someone adds a recording (R1.13). */
export function VoicePackDialog() {
  const { pack, open, waitsFor, error, get, close, stop } = useVoiceStore();
  if (!pack) return null;
  const started = pack.got > 0 && !pack.getting;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <span className="mb-2 flex size-10 items-center justify-center rounded-full bg-accent text-primary">
            <SoundIcon className="size-5" />
          </span>
          <DialogTitle>{pack.getting ? 'Getting the voice pack' : 'Let Anukri listen'}</DialogTitle>
          <DialogDescription>
            {!pack.supported
              ? 'The voice pack works on Windows computers with an Intel or AMD processor only, for now.'
              : pack.getting
                ? waitsFor
                  ? `You can go on working. Anukri reads "${waitsFor}" as soon as the pack is here.`
                  : 'You can go on working. Anukri tells you when it is here.'
                : 'To write what you say, and to read videos and recordings, Anukri needs its voice pack. You get it once. Then it works without the internet, and your voice never leaves this computer.'}
          </DialogDescription>
        </DialogHeader>
        {error && !pack.getting && <Failed error={error} />}
        {pack.getting ? (
          <Coming pack={pack} />
        ) : (
          pack.supported && (
            <p className="text-sm text-muted-foreground">
              {started ? `${inSize(pack.size - pack.got)} left of ${inSize(pack.size)}. ` : `${inSize(pack.size)} to download. `}
              {pack.fast ? 'It uses your NVIDIA card, so it reads fast.' : 'It uses the processor, so a long recording takes a while.'}
            </p>
          )
        )}
        <DialogFooter>
          {pack.getting ? (
            <>
              <Button variant="ghost" onClick={() => void stop()}>
                Stop
              </Button>
              <Button variant="outline" onClick={close}>
                Go on working
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                {pack.supported ? 'Not now' : 'Close'}
              </Button>
              {pack.supported && <Button onClick={() => void get()}>{started ? 'Go on' : 'Get the voice pack'}</Button>}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The same pack in Settings: what is here, and a way to take it off again. */
export function VoicePackSetting() {
  const { pack, error, refresh, get, stop, remove } = useVoiceStore();
  const confirm = useConfirmStore((s) => s.confirm);
  useEffect(() => void refresh(), [refresh]);
  if (!pack) return null;

  const takeOff = async () => {
    const yes = await confirm({
      title: 'Remove the voice pack?',
      message: 'What Anukri has read from your recordings stays. To read new ones, you get the pack again.',
      confirmText: 'Remove',
    });
    if (!yes) return;
    try {
      await remove();
    } catch (e) {
      toast.error('The voice pack is still here', { description: String(e) });
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center gap-3">
        <SoundIcon className="size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {pack.ready ? 'Ready' : pack.getting ? 'On its way' : pack.got > 0 ? 'Not complete' : 'Not on this computer yet'}
          </p>
          <p className="text-xs text-muted-foreground">
            {pack.supported
              ? `${inSize(pack.size)}, ${pack.fast ? 'for your NVIDIA card' : 'for the processor'}. It holds Whisper, a speech model, and works without the internet.`
              : 'It works on Windows computers with an Intel or AMD processor only, for now.'}
          </p>
        </div>
        {pack.ready ? (
          <Button variant="outline" size="sm" onClick={() => void takeOff()}>
            Remove
          </Button>
        ) : pack.getting ? (
          <Button variant="outline" size="sm" onClick={() => void stop()}>
            Stop
          </Button>
        ) : (
          pack.supported && (
            <Button size="sm" onClick={() => void get()}>
              {pack.got > 0 ? 'Go on' : 'Get it'}
            </Button>
          )
        )}
      </div>
      {pack.getting && <Coming pack={pack} />}
      {error && !pack.getting && !pack.ready && <Failed error={error} />}
    </div>
  );
}
