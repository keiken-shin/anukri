import { Switch } from '@/components/ui/switch';
import { useSettingsStore } from '@/stores/settingsStore';
import { Setting, Settings } from './Setting';

export function ChatPanel() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <Settings>
      <Setting id="notes" control="setting-notes">
        <Switch id="setting-notes" checked={settings.auto_remember} onCheckedChange={(v) => updateSetting('auto_remember', v)} />
      </Setting>
      <Setting id="graph" control="setting-graph">
        <Switch id="setting-graph" checked={settings.show_graph_panel} onCheckedChange={(v) => updateSetting('show_graph_panel', v)} />
      </Setting>
    </Settings>
  );
}
