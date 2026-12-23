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
  const projects = useProjectStore((s) => s.projects).filter((p) => !p.archived);
  const on = useSettingsStore((s) => s.settings.auto_remember);
  const updateSetting = useSettingsStore((s) => s.updateSetting);

  return (
    <Page>
      <PageHeader
        title="Notes"
        description='The little things worth remembering, so you never have to say them twice. Write your own, press "Remember this", or let Anukri note them down.'
      />
      <div className="flex flex-col gap-10">
        <div className="flex items-center justify-between gap-8 rounded-xl border px-4 py-3">
          <div>
            <Label htmlFor="auto-remember">Take notes as you chat</Label>
            <p className="mt-0.5 text-sm text-muted-foreground">
              When something is worth keeping, Anukri writes it down. You see it right under the answer, and you can always undo it.
            </p>
          </div>
          <Switch id="auto-remember" checked={on} onCheckedChange={(v) => updateSetting('auto_remember', v)} />
        </div>

        <MemoryBlocks />

        {projects.length > 0 && (
          <Section title="In your workspaces" description="Every workspace has notes of its own.">
            <List>
              {projects.map((p) => (
                <ListRow
                  key={p.id}
                  icon={p.isolated ? IsolatedIcon : SharedIcon}
                  title={p.name}
                  detail={p.isolated ? 'Isolated: keeps its notes to itself' : 'Shared: knows you too'}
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
