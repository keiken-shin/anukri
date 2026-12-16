import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { ChatPage } from '@/pages/ChatPage';
import { MemoriesPage } from '@/pages/MemoriesPage';
import { KnowledgeGraphPage } from '@/pages/KnowledgeGraphPage';
import { ProjectsPage } from '@/pages/ProjectsPage';
import { ProjectWorkspacePage } from '@/pages/ProjectWorkspacePage';
import { useSessionStore } from '@/stores/sessionStore';
import { useGraphStore } from '@/stores/graphStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { useProjectStore } from '@/stores/projectStore';
import { useRunStore } from '@/stores/runStore';
import { Toaster } from '@/components/ui/sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

function App() {
  const { fetchSessions } = useSessionStore();
  const { fetchGraph } = useGraphStore();
  const { fetchSettings } = useSettingsStore();
  const { fetchProviders } = useProviderStore();
  const { fetchProjects } = useProjectStore();

  // Initialize all data on app start
  useEffect(() => {
    let unlisten: (() => void) | undefined;

    const init = async () => {
      // Attach the run listener first and only once, at app level. The agent
      // loop lives in Rust and reports through one event channel, so a run
      // keeps streaming into the store while the user is on another page.
      unlisten = await useRunStore.getState().start();
      await useRunStore.getState().resume();

      await fetchSettings();
      await fetchProviders();
      await fetchProjects();
      await fetchSessions();
      await fetchGraph();
    };
    init().catch(console.error);

    return () => unlisten?.();
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<ProjectsPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:sessionId" element={<ChatPage />} />
          <Route path="/memories" element={<MemoriesPage />} />
          <Route path="/knowledge-graph" element={<KnowledgeGraphPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <ConfirmDialog />
      <Toaster position="bottom-right" />
    </BrowserRouter>
  );
}

export default App;
