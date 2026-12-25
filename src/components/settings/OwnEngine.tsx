import { useEffect } from 'react';
import { toast } from 'sonner';
import { Check } from '@/components/icons';
import { SetUp } from '@/components/models/SetUp';
import { Button } from '@/components/ui/button';
import { useConfirmStore } from '@/stores/confirmStore';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { inSize } from '@/utils';
import { Setting } from './Setting';

/** The engine that Anukri brings itself: get it, use it, or take it off again. */
export function OwnEngine() {
  const { engine, look, useOwn, remove } = useModelStore();
  const host = useSettingsStore((s) => s.settings.ollama_host);
  const confirm = useConfirmStore((s) => s.confirm);
  useEffect(() => void look(), [look]);
  if (!engine?.supported) return null;
  const inUse = engine.ready && host === engine.at;

  const takeOff = async () => {
    const yes = await confirm({
      title: "Remove Anukri's engine?",
      message: `This frees ${inSize(engine.takes)}. Your chats and documents stay. ${inUse ? 'Anukri then needs another model server, or this one again.' : 'You can get it again.'}`,
      confirmText: 'Remove',
    });
    if (!yes) return;
    try {
      await remove();
    } catch (e) {
      toast.error('The engine is still here', { description: String(e) });
    }
  };

  return (
    <Setting
      id="engine"
      below
      extra={
        inUse && (
          <span className="flex items-center gap-1 text-xs font-medium text-success">
            <Check className="size-3.5" />
            In use
          </span>
        )
      }
    >
      {engine.ready && (
        <div className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <span className="flex-1">It is on this computer, and takes {inSize(engine.takes)}.</span>
          {!inUse && (
            <Button size="sm" onClick={() => void useOwn()}>
              Use it
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void takeOff()}>
            Remove
          </Button>
        </div>
      )}
      <SetUp more={engine.ready} />
    </Setting>
  );
}
