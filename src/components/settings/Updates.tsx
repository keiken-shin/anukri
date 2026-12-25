import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUpdateStore } from '@/stores/updateStore';
import { Setting } from './Setting';

export function Updates() {
  const { step, version, notes, part, error, look, get, restart } = useUpdateStore();
  const { settings, updateSetting } = useSettingsStore();
  const says = {
    idle: '',
    looking: 'Looking...',
    none: 'You have the newest version.',
    there: `Version ${version} is here.`,
    getting: `Getting version ${version}, ${Math.round(part * 100)}%.`,
    ready: `Version ${version} is ready. It starts when Anukri opens again.`,
    closing: 'Anukri closes now, and opens again by itself.',
  }[step];
  return (
    <Setting id="updates" control="setting-updates" below extra={<Switch id="setting-updates" checked={settings.look_for_updates} onCheckedChange={(v) => updateSetting('look_for_updates', v)} />}>
      <div className="flex min-h-8 items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground tabular-nums" role="status">
          {error ?? says}
        </p>
        {step === 'there' ? (
          <Button size="sm" onClick={() => void get()}>
            Get it
          </Button>
        ) : step === 'ready' ? (
          <Button size="sm" onClick={() => void restart()}>
            Restart
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled={step === 'looking' || step === 'getting' || step === 'closing'} onClick={() => void look()}>
            Look now
          </Button>
        )}
      </div>
      {step === 'getting' && <Progress value={part * 100} aria-label="Getting the new version" className="mt-3" />}
      {notes && (step === 'there' || step === 'getting' || step === 'ready') && (
        <p className="mt-3 max-w-lg rounded-lg border bg-card p-3 text-sm leading-relaxed whitespace-pre-line">{notes}</p>
      )}
    </Setting>
  );
}
