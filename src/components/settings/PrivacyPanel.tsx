import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Folder } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useModelStore } from '@/stores/modelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { ClearKinds, StartLikeNew } from './ClearThings';
import { Setting, Settings } from './Setting';

export function PrivacyPanel() {
  const host = useSettingsStore((s) => s.settings.ollama_host);
  const updates = useSettingsStore((s) => s.settings.look_for_updates);
  const { engine, look } = useModelStore();
  useEffect(() => void look(), [look]);
  const own = engine?.at === host;
  const leaves: [string, string][] = [
    ['Your questions', own ? "They stay on this computer. Anukri's own engine answers them." : `They go to your model server, ${host}, with the passages that fit them.`],
    ['Web searches', 'Only in a chat where you turn on the web. The search words go to DuckDuckGo, and a link is read from its own site.'],
    ['New models', "For Anukri's own engine, they come from huggingface.co, and the engine from github.com. With Ollama, they come from ollama.com. Only when you ask for one, and nothing of yours is sent."],
    ['New versions', updates ? 'Once a day, Anukri asks github.com if there is a newer one. Nothing of yours is sent. You can turn it off in About Anukri.' : 'Anukri asks github.com only when you select Look now, in About Anukri.'],
    ['The voice pack', 'Anukri downloads it from huggingface.co and github.com, once, when you ask for it. Nothing of yours is sent.'],
  ];
  return (
    <Settings>
      <Setting id="data">
        <Button
          variant="outline"
          size="sm"
          onClick={() => invoke('open_data_folder').catch((e) => toast.error('Could not open the folder', { description: String(e) }))}
        >
          <Folder />
          Open the folder
        </Button>
      </Setting>
      <Setting id="leaves" below>
        <dl className="grid grid-cols-[8.5rem_1fr] gap-x-6 gap-y-3 text-sm leading-relaxed">
          {leaves.map(([what, where]) => (
            <div key={what} className="contents">
              <dt>{what}</dt>
              <dd className="max-w-md break-words text-muted-foreground">{where}</dd>
            </div>
          ))}
        </dl>
      </Setting>
      <Setting id="usage">
        <Badge variant="outline">None</Badge>
      </Setting>
      <Setting id="clear" below>
        <ClearKinds />
      </Setting>
      <Setting id="fresh">
        <StartLikeNew />
      </Setting>
    </Settings>
  );
}
