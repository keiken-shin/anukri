import { useEffect } from 'react';
import { AlertCircle, Download } from '@/components/icons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useProviderStore } from '@/stores/providerStore';
import { useModelStore, type Offer } from '@/stores/modelStore';
import { cn, inSize } from '@/utils';

/**
 * One click gets a model that fits this computer, and the small one that
 * searches documents. `have`: there is a chat model already, so only the small
 * one is offered, or nothing.
 */
export function GetModel({ have, step, disabled, className }: { have: boolean; step?: string; disabled?: boolean; className?: string }) {
  const { advice, coming, error, advise, get, stop } = useModelStore();
  const server = useProviderStore((s) => s.server);
  const where = server === 'Model server' ? 'your model server' : server;
  useEffect(() => void advise(), [advise, server]);
  if (!advice) return null;
  // Only Ollama can be asked to get a model. The others have their own way.
  if (server !== 'Ollama') {
    if (have && advice.search_here) return null;
    return (
      <div className={cn('rounded-lg border bg-card p-3 text-left', className)}>
        <p className="text-sm">{have ? 'Let Anukri search your documents' : `Load a model in ${where}`}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {have
            ? `It needs one more small model, qwen3-embedding 0.6B. Add it in ${where}, or keep Ollama running with it on this computer.`
            : 'Then come back. Anukri uses the models it finds there.'}
        </p>
      </div>
    );
  }
  const offers: Offer[] = [...(have ? [] : [advice.chat]), ...(advice.search_here ? [] : [advice.search])];
  if (!offers.length && !coming) return null;

  const size = inSize(offers.reduce((sum, o) => sum + o.bytes, 0));
  const all = coming && coming.got >= coming.size * 0.995;
  return (
    <div className={cn('rounded-lg border bg-card p-3 text-left', disabled && 'opacity-60', className)}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            {step}
            {coming ? `Getting ${coming.name}` : have ? 'Let Anukri search your documents' : 'Get a model that fits this computer'}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground tabular-nums" role={coming ? 'status' : undefined}>
            {coming
              ? all
                ? 'Almost done. Ollama checks it.'
                : `${inSize(coming.got)} of ${inSize(coming.size)}. You can go on, it comes in meanwhile.`
              : have
                ? `It needs one more small model, ${size}.`
                : advice.search_here
                  ? `${advice.chat.name}, ${size}.`
                  : `${advice.chat.name}, and a small one that searches your documents. ${size} in all.`}
          </p>
        </div>
        {coming ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void stop()}>
            Stop
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={disabled} onClick={() => void get(offers)}>
            <Download />
            Get it
          </Button>
        )}
      </div>
      {coming && <Progress value={(coming.got / coming.size) * 100} aria-label={`Getting ${coming.name}`} className="mt-3" />}
      {error && !coming && (
        <Alert variant="destructive" className="mt-3 py-2">
          <AlertCircle />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
