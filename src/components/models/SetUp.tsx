import { useEffect, useState } from 'react';
import { AlertCircle } from '@/components/icons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useModelStore, type Choice } from '@/stores/modelStore';
import { cn, inSize } from '@/utils';

/** Words for people who do not know model names. */
const SIZE: Record<string, string> = { 'qwen3.5-4b': 'Small', 'qwen3.5-9b': 'Medium', 'qwen3.8-27b': 'Large' };
const sizeOf = (c: Choice) => SIZE[c.name] ?? c.name;

/**
 * One button that gets everything: Anukri's own engine, a model that fits this
 * computer, and the one that searches documents. `more`: the engine is here,
 * and this gets one more model for it.
 */
export function SetUp({ more, className }: { more?: boolean; className?: string }) {
  const { engine, coming, engineError, look, setUp, stop } = useModelStore();
  const [picked, setPicked] = useState('');
  useEffect(() => void look(), [look]);
  if (!engine?.supported) return null;

  const ours = coming?.ours ? coming : null;
  const choices = engine.choices.filter((c) => !more || !c.here);
  if (more && !choices.length && !ours) return null;
  const choice = choices.find((c) => c.name === picked) ?? choices[0];
  const short = choice && choice.to_get > 0 && engine.free < choice.to_get + 1.5e9;

  let about = 'This computer has too little memory to run a model. Anukri can use one on another computer.';
  if (ours) {
    about = ours.trying ? 'Almost done. Anukri tries it out, which can take a minute or two.' : ours.size <= 1 ? 'It begins.' : `${inSize(ours.got)} of ${inSize(ours.size)}. You can go on, it comes in meanwhile.`;
  } else if (choice) {
    about =
      choice.to_get === 0
        ? 'Everything is here already. It takes a minute.'
        : more
          ? `${inSize(choice.to_get)} to download.`
          : `Anukri gets all it needs, ${inSize(choice.to_get)}. It stays on this computer.`;
  }

  return (
    <div className={cn('rounded-lg border bg-card p-3 text-left', className)}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm">{ours ? 'Setting it up' : more ? 'Get another model' : 'Set it up for me'}</p>
          <p className="text-xs leading-relaxed text-muted-foreground tabular-nums" role={ours ? 'status' : undefined}>
            {about}
          </p>
        </div>
        {ours ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void stop()}>
            Stop
          </Button>
        ) : (
          choice && (
            <Button type="button" size="sm" disabled={!!coming || short} onClick={() => void setUp(choice.name)}>
              {more ? 'Get it' : 'Set it up'}
            </Button>
          )
        )}
      </div>
      {ours && <Progress value={(ours.got / ours.size) * 100} aria-label="Setting it up" className={cn('mt-3', ours.trying && 'motion-safe:animate-pulse')} />}
      {!ours && choice && (
        <>
          {choices.length > 1 && (
            <div className="mt-3 flex items-center gap-3 border-t pt-3 text-xs text-muted-foreground">
              <label htmlFor="setup-model" className="flex-1">
                {choice === choices[0] ? 'Best for this computer' : 'Your choice'}
              </label>
              <Select value={choice.name} onValueChange={setPicked}>
                <SelectTrigger id="setup-model" size="sm" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {choices.map((c) => (
                    <SelectItem key={c.name} value={c.name}>
                      {sizeOf(c)}, {c.to_get ? inSize(c.to_get) : 'here already'}, {c.quick ? 'quick here' : 'slow here'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {!choice.quick && (
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {choices.some((c) => c.quick)
                ? 'This one is more than your graphics card holds, so its answers are slow.'
                : 'This computer has no strong graphics card, so answers are slow. With a document, the first word can take half a minute or more.'}
            </p>
          )}
          {short && (
            <p className="mt-3 text-xs leading-relaxed text-destructive">
              There is too little free space on the disk. It needs {inSize(choice.to_get + 1.5e9)}, and {inSize(engine.free)} is free.
            </p>
          )}
        </>
      )}
      {engineError && !ours && (
        <Alert variant="destructive" className="mt-3 py-2">
          <AlertCircle />
          <AlertDescription>{engineError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
