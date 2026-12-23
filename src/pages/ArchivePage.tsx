import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageSquare, WorkspaceIcon } from '@/components/icons';
import { ChatMenu } from '@/components/chat/ChatMenu';
import { RenameInput } from '@/components/common/ItemMenu';
import { List, ListRow } from '@/components/common/ListRow';
import { Nothing, Page, PageHeader, Section } from '@/components/common/Page';
import { WorkspaceMenu } from '@/components/workspace/WorkspaceMenu';
import { useProjectStore } from '@/stores/projectStore';
import { useChoose } from '@/hooks/useChoose';
import { useSessionStore } from '@/stores/sessionStore';
import { formatRelativeTime } from '@/utils';

/** What was put away: out of the side bar and the lists, and not deleted (T8.10). */
export function ArchivePage() {
  const navigate = useNavigate();
  const { chosen, click } = useChoose();
  const { projects, updateProject } = useProjectStore();
  const { sessions, updateSession } = useSessionStore();
  const [renaming, setRenaming] = useState<string | null>(null);
  const workspaces = projects.filter((p) => p.archived);
  const chats = sessions.filter((s) => s.archived);

  return (
    <Page>
      <PageHeader title="Archive" description="Put away, not gone. Open anything here to read it, or use its menu to take it out again." />
      {workspaces.length + chats.length === 0 && <Nothing>Nothing here. When you are done with a chat or a workspace, archive it from its menu.</Nothing>}
      <div className="flex flex-col gap-10">
        {workspaces.length > 0 && (
          <Section title="Workspaces">
            <List>
              {workspaces.map((p) => (
                <ListRow
                  key={p.id}
                  icon={WorkspaceIcon}
                  title={p.name}
                  detail={p.description}
                  end={`${formatRelativeTime(p.last_opened_at || p.updated_at)} ago`}
                  onOpen={() => navigate(`/workspaces/${p.id}`)}
                  editing={
                    renaming === p.id && (
                      <RenameInput
                        initial={p.name}
                        onDone={(name) => {
                          setRenaming(null);
                          if (name) void updateProject(p.id, { name });
                        }}
                      />
                    )
                  }
                  menu={(dots) => <WorkspaceMenu workspace={p} trigger={dots} onRename={() => setRenaming(p.id)} />}
                />
              ))}
            </List>
          </Section>
        )}
        {chats.length > 0 && (
          <Section title="Chats">
            <List>
              {chats.map((c) => (
                <ListRow
                  key={c.id}
                  icon={MessageSquare}
                  title={c.title}
                  detail={projects.find((p) => p.id === c.project_id)?.name}
                  end={`${formatRelativeTime(c.updated_at)} ago`}
                  chatId={c.id}
                  chosen={chosen(c.id)}
                  onOpen={click(c.id, () => navigate(`/chat/${c.id}`))}
                  editing={
                    renaming === c.id && (
                      <RenameInput
                        initial={c.title}
                        onDone={(title) => {
                          setRenaming(null);
                          if (title) void updateSession(c.id, { title });
                        }}
                      />
                    )
                  }
                  menu={(dots) => <ChatMenu chat={c} trigger={dots} onRename={() => setRenaming(c.id)} />}
                />
              ))}
            </List>
          </Section>
        )}
      </div>
    </Page>
  );
}
