import { START_PARTS } from '@/components/chat/startPage';
import { Switch } from '@/components/ui/switch';
import { useSettingsStore } from '@/stores/settingsStore';
import { Setting, Settings } from './Setting';

export function StartPanel() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <Settings>
      <Setting id="start" below>
        <ul className="-mt-1 flex flex-col divide-y">
          {START_PARTS.map(({ key, label }) => (
            <li key={key} className="flex items-center justify-between gap-6 py-2.5">
              <label htmlFor={key} className="text-sm">
                {label}
              </label>
              <Switch id={key} checked={settings[key]} onCheckedChange={(v) => updateSetting(key, v)} />
            </li>
          ))}
        </ul>
      </Setting>
    </Settings>
  );
}
