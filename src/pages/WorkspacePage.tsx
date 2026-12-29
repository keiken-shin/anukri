import { useEffect, useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { IsolatedIcon, Settings, SharedIcon } from '@/components/icons';
import { Nothing, Page, PageHeader } from '@/components/common/Page';
import { CheckTextButton } from '@/components/drafts/CheckText';
import { ChatsTab } from '@/components/workspace/ChatsTab';
import { KnowledgeTab } from '@/components/workspace/KnowledgeTab';
import { SettingsDialog } from '@/components/workspace/SettingsDialog';
import { SourcesTab } from '@/components/workspace/SourcesTab';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { hold } from '@/utils/softly';

const TABS = { chats: 'Chats', sources: 'Sources', knowledge: 'Knowledge' };

/** One workspace (T8.7): what was said, what it reads, and what it knows. */
export function WorkspacePage() {
  const { workspaceId: id = '' } = useParams();
  // In the address, so another page can link to a tab, and Back returns to it.
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'chats';
  // In the address too: the workspace's menu opens it from anywhere.
  const settings = params.has('settings');
  const setSettings = (on: boolean) => setParams(on ? { tab, settings: '1' } : { tab }, { replace: true });

  const { projects, loading, touchProject, filesByProject, fetchProjectFiles } = useProjectStore();
  const sessions = useSessionStore((s) => s.sessions);
  const workspace = projects.find((p) => p.id === id);
  const chats = useMemo(() => sessions.filter((s) => s.project_id === id && !s.archived), [sessions, id]);
  const files = filesByProject[id] ?? [];

  useEffect(() => {
    touchProject(id);
    void hold(fetchProjectFiles(id));
    void hold(useSessionStore.getState().fetchProjectSessions(id));
  }, [id, touchProject, fetchProjectFiles]);

  if (!workspace) return <Page>{!loading && <Nothing>This workspace is not there any more.</Nothing>}</Page>;

  const Scope = workspace.isolated ? IsolatedIcon : SharedIcon;
  return (
    <Page>
      <PageHeader
        className="mb-5"
        title={workspace.name}
        note={workspace.archived && 'Archived'}
        description={workspace.description}
        actions={
          <>
            {files.length > 0 && <CheckTextButton workspaceId={id} variant="ghost" />}
            <Button variant="ghost" onClick={() => setSettings(true)} className="-mr-3 text-muted-foreground">
              <Settings />
              Settings
            </Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })} className="gap-0">
        <TabsList variant="line" className="mb-7 h-auto w-full justify-start gap-6 border-b p-0">
          {Object.entries(TABS).map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="flex-none px-0 pt-0 pb-2.5 group-data-[orientation=horizontal]/tabs:after:-bottom-px">
              {label}
              {value === 'sources' && files.length > 0 && (
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{files.length}</span>
              )}
            </TabsTrigger>
          ))}
          <button
            type="button"
            onClick={() => setSettings(true)}
            className="mb-2.5 ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            title={workspace.isolated ? 'It keeps its notes and graph to itself' : 'What Anukri learns here helps in your other chats too'}
          >
            <Scope className="size-4" />
            {workspace.isolated ? 'Isolated' : 'Shared'}
          </button>
        </TabsList>
        <TabsContent value="chats">
          <ChatsTab workspaceId={id} chats={chats} />
        </TabsContent>
        <TabsContent value="sources">
          <SourcesTab project={workspace} files={files} />
        </TabsContent>
        <TabsContent value="knowledge">
          <KnowledgeTab key={`${id}-${workspace.isolated}`} workspace={workspace} />
        </TabsContent>
      </Tabs>
      {settings && <SettingsDialog workspace={workspace} onClose={() => setSettings(false)} />}
    </Page>
  );
}
