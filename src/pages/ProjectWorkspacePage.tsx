import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { ProjectWorkspaceHeader, type Tab } from '@/components/project-workspace/ProjectWorkspaceHeader';
import { ProjectChatTab } from '@/components/project-workspace/ProjectChatTab';
import { ProjectFilesTab } from '@/components/project-workspace/ProjectFilesTab';
import { ProjectGraphTab } from '@/components/project-workspace/ProjectGraphTab';
import { ProjectTimelineTab } from '@/components/project-workspace/ProjectTimelineTab';
import { ProjectSettingsTab } from '@/components/project-workspace/ProjectSettingsTab';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';

export function ProjectWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { projects, fetchProjects, touchProject, filesByProject, fetchProjectFiles } = useProjectStore();
  const { sessions } = useSessionStore();

  const [tab, setTab] = useState<Tab>('Chat');

  const project = projects.find((p) => p.id === projectId);
  const projectSessions = useMemo(
    () => sessions.filter((s) => s.project_id === projectId),
    [sessions, projectId]
  );
  const files = projectId ? (filesByProject[projectId] || []) : [];

  // Load project list (deep-link), files, and mark as recently opened.
  useEffect(() => {
    if (!projects.length) fetchProjects();
  }, []);

  useEffect(() => {
    if (projectId) {
      touchProject(projectId);
      fetchProjectFiles(projectId);
      useSessionStore.getState().fetchProjectSessions(projectId);
    }
  }, [projectId]);

  if (!project) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>Project not found</EmptyTitle>
          <EmptyDescription>It may have been deleted.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="flex h-full flex-col gap-0">
      <ProjectWorkspaceHeader project={project} filesCount={files.length} />
      <div className="flex-1 overflow-y-auto">
        <TabsContent value="Chat">
          <ProjectChatTab projectId={project.id} projectSessions={projectSessions} />
        </TabsContent>
        <TabsContent value="Files">
          <ProjectFilesTab project={project} files={files} />
        </TabsContent>
        <TabsContent value="Graph" className="h-full">
          <ProjectGraphTab projectId={project.id} />
        </TabsContent>
        <TabsContent value="Timeline">
          <ProjectTimelineTab projectSessions={projectSessions} />
        </TabsContent>
        <TabsContent value="Settings">
          <ProjectSettingsTab key={project.id} project={project} />
        </TabsContent>
      </div>
    </Tabs>
  );
}