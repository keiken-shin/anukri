import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';
import { Setting, Settings } from './Setting';

export function YouPanel() {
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
      <Setting id="known">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            useUiStore.getState().closeSettings();
            useUiStore.getState().openNotes();
          }}
        >
          View notes
        </Button>
      </Setting>
    </Settings>
  );
}
