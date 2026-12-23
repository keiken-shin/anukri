import { lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { WorkspacesPage } from '@/pages/WorkspacesPage';

// Every page but the first is loaded when it is first opened, so the chat's
// Markdown and maths code and the graph editor are not in the start-up file.
const ChatPage = lazy(() => import('@/pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const MemoryPage = lazy(() => import('@/pages/MemoryPage').then((m) => ({ default: m.MemoryPage })));
const ArchivePage = lazy(() => import('@/pages/ArchivePage').then((m) => ({ default: m.ArchivePage })));
const DraftsPage = lazy(() => import('@/pages/DraftsPage').then((m) => ({ default: m.DraftsPage })));
const GraphPage = lazy(() => import('@/pages/GraphPage').then((m) => ({ default: m.GraphPage })));
const WorkspacePage = lazy(() => import('@/pages/WorkspacePage').then((m) => ({ default: m.WorkspacePage })));
import { useSessionStore } from '@/stores/sessionStore';
import { useGraphStore } from '@/stores/graphStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { useProjectStore } from '@/stores/projectStore';
import { useRunStore } from '@/stores/runStore';
import { Toaster } from '@/components/ui/sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { VoicePackDialog } from '@/components/voice/VoicePack';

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
          <Route index element={<WorkspacesPage />} />
          <Route path="/workspaces" element={<WorkspacesPage />} />
          <Route path="/workspaces/:workspaceId" element={<WorkspacePage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:sessionId" element={<ChatPage />} />
          <Route path="/memory" element={<MemoryPage />} />
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/archive" element={<ArchivePage />} />
          <Route path="/drafts" element={<DraftsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <ConfirmDialog />
      <VoicePackDialog />
      {/* Under a page's own buttons, and clear of the Send button. */}
      <Toaster position="top-right" offset={{ top: 132, right: 24 }} closeButton />
    </BrowserRouter>
  );
}

export default App;
