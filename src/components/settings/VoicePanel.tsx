import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { VoicePackSetting } from '@/components/voice/VoicePack';
import { useSettingsStore } from '@/stores/settingsStore';
import { Setting, Settings } from './Setting';

/** Codes that Whisper knows. The name is in the language itself. */
const LANGUAGES: [string, string][] = [
  ['en', 'English'],
  ['hi', 'हिन्दी'],
  ['bn', 'বাংলা'],
  ['ta', 'தமிழ்'],
  ['te', 'తెలుగు'],
  ['mr', 'मराठी'],
  ['ur', 'اردو'],
  ['ar', 'العربية'],
  ['de', 'Deutsch'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['it', 'Italiano'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['pt', 'Português'],
  ['ru', 'Русский'],
  ['zh', '中文'],
];

// Radix Select has no empty value, so "the one of Windows" gets a name.
const WINDOWS = '__windows__';

function MicrophoneSelect() {
  const { settings, updateSetting } = useSettingsStore();
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  const look = () => void invoke<{ id: string; name: string }[]>('microphones').then(setList, () => setList([]));
  useEffect(look, []);
  const chosen = settings.microphone;
  return (
    <Select
      value={chosen || WINDOWS}
      onValueChange={(v) => updateSetting('microphone', v === WINDOWS ? '' : v)}
      // One can be plugged in while this is on screen.
      onOpenChange={(open) => open && look()}
    >
      <SelectTrigger id="setting-microphone" className="w-72 [&>span]:block! [&>span]:truncate">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value={WINDOWS}>The one Windows uses</SelectItem>
        <SelectSeparator />
        {list?.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {m.name}
          </SelectItem>
        ))}
        {chosen && !list?.some((m) => m.id === chosen) && (
          <SelectItem value={chosen}>{list ? 'Not connected now' : 'Looking for it'}</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}

export function VoicePanel() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <Settings>
      <Setting id="pack" below>
        <VoicePackSetting />
      </Setting>
      <Setting id="language" control="setting-language">
        <Select value={settings.dictation_language} onValueChange={(v) => updateSetting('dictation_language', v)}>
          <SelectTrigger id="setting-language" className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="auto">Anukri finds out</SelectItem>
            <SelectSeparator />
            {LANGUAGES.map(([code, name]) => (
              <SelectItem key={code} value={code}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Setting>
      <Setting id="microphone" control="setting-microphone">
        <MicrophoneSelect />
      </Setting>
    </Settings>
  );
}
