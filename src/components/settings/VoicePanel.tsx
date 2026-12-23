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
      <Setting id="microphone" />
    </Settings>
  );
}
