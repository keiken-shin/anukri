import { useNavigate } from 'react-router-dom';
import { IsolatedIcon, SharedIcon } from '@/components/icons';
import { List, ListRow } from '@/components/common/ListRow';
import { Page, PageHeader, Section } from '@/components/common/Page';
import { MemoryBlocks } from '@/components/memory/MemoryBlocks';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';

/**
 * What the app remembers, apart from any one chat. A workspace's own notes are
 * on its Knowledge tab; this page says where they are.
 */
export function MemoryPage() {
  const navigate = useNavigate();
  const projects = useProjectStore((s) => s.projects);
  const on = useSettingsStore((s) => s.settings.auto_remember);
  const updateSetting = useSettingsStore((s) => s.updateSetting);

  return (
    <Page>
      <PageHeader
        title="Memory"
        description='Short notes that go into your chats, so you do not have to say things twice. You can write them, ask for one with "Remember this" under a message, or let the app do it.'
      />
      <div className="flex flex-col gap-10">
        <div className="flex items-center justify-between gap-8 rounded-xl border px-4 py-3">
          <div>
            <Label htmlFor="auto-remember">Learn from chats</Label>
            <p className="mt-0.5 text-sm text-muted-foreground">
              After an answer, the app keeps what is worth keeping. You see each note under the answer and can undo it.
            </p>
          </div>
          <Switch id="auto-remember" checked={on} onCheckedChange={(v) => updateSetting('auto_remember', v)} />
        </div>

        <MemoryBlocks />

        {projects.length > 0 && (
          <Section title="In your workspaces" description="Each workspace keeps its own notes about its work.">
            <List>
              {projects.map((p) => (
                <ListRow
                  key={p.id}
                  icon={p.isolated ? IsolatedIcon : SharedIcon}
                  title={p.name}
                  detail={p.isolated ? 'Isolated: it does not see the notes above' : 'Shared: it sees "About you" too'}
                  onOpen={() => navigate(`/workspaces/${p.id}?tab=knowledge`)}
                />
              ))}
            </List>
          </Section>
        )}
      </div>
    </Page>
  );
}
