import { useState } from 'react';
import { START_PARTS } from '@/components/chat/startPage';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useSettingsStore } from '@/stores/settingsStore';
import { Setting, Settings } from './Setting';

export function StartPanel() {
  const { settings, updateSetting } = useSettingsStore();
  const [name, setName] = useState(settings.user_name);
  return (
    <Settings>
      <Setting id="name" control="setting-name">
        <Input
          id="setting-name"
          value={name}
          maxLength={40}
          onChange={(e) => {
            setName(e.target.value);
            void updateSetting('user_name', e.target.value.trim());
          }}
          placeholder="Your name"
          autoComplete="off"
          spellCheck={false}
          className="w-56"
        />
      </Setting>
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
