import { RunAlerts } from '@/components/chat/RunNotice';
import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { part, readParts, useSoftLocation } from '@/utils/softly';
import { AppShell } from '@/components/layout/AppShell';
import { WorkspacesPage } from '@/pages/WorkspacesPage';

// Every page but the first is loaded when it is first opened, so the chat's
// Markdown and maths code and the graph editor are not in the start-up file.
const ChatPage = part(() => import('@/pages/ChatPage').then((m) => m.ChatPage));
const MemoryPage = part(() => import('@/pages/MemoryPage').then((m) => m.MemoryPage));
const ArchivePage = part(() => import('@/pages/ArchivePage').then((m) => m.ArchivePage));
const DraftsPage = part(() => import('@/pages/DraftsPage').then((m) => m.DraftsPage));
const GraphPage = part(() => import('@/pages/GraphPage').then((m) => m.GraphPage));
const WorkspacePage = part(() => import('@/pages/WorkspacePage').then((m) => m.WorkspacePage));
// Seen once, so its film and its paintings are not in the start-up file.
const Welcome = lazy(() => import('@/components/welcome/Welcome').then((m) => ({ default: m.Welcome })));
import { useSessionStore } from '@/stores/sessionStore';
import { useGraphStore } from '@/stores/graphStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProjectStore } from '@/stores/projectStore';
import { useRunStore } from '@/stores/runStore';
import { useUiStore } from '@/stores/uiStore';
import { Toaster } from '@/components/ui/sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { RightClick } from '@/components/common/RightClick';
import { answerDiagramChecks } from '@/services/diagram';
import { VoicePackDialog } from '@/components/voice/VoicePack';
import { tellCleared } from '@/components/settings/ClearThings';
import { lookByItself } from '@/stores/updateStore';
import { serveOwnWindow } from '@/services/ownWindow';

function Pages() {
  return (
    <Routes location={useSoftLocation()}>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/chat" replace />} />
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
  );
}

/** Nothing of the app shows until it is known who is here, or it would flash up before the film. */
const Cover = () => <div className="fixed inset-0 z-40 bg-background" />;

function App() {
  const { fetchSessions } = useSessionStore();
  const { fetchGraph } = useGraphStore();
  const { fetchSettings } = useSettingsStore();
  const { fetchProjects } = useProjectStore();
  const welcome = useUiStore((s) => s.welcome);

  // Initialize all data on app start
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let stopChecks: (() => void) | undefined;
    const stopLooking = lookByItself();
    const stopServing = serveOwnWindow();

    const init = async () => {
      // Attach the run listener first and only once, at app level. The agent
      // loop lives in Rust and reports through one event channel, so a run
      // keeps streaming into the store while the user is on another page.
      unlisten = await useRunStore.getState().start();
      await useRunStore.getState().resume();
      stopChecks = await answerDiagramChecks();

      await fetchSettings();
      const known = useSettingsStore.getState().settings.first_start_done;
      if (known) useUiStore.setState({ welcome: false });
      await fetchProjects();
      await fetchSessions();
      if (!known) {
        // Someone with chats or workspaces was here before the first start existed.
        const used = useSessionStore.getState().sessions.length + useProjectStore.getState().projects.length > 0;
        useUiStore.setState({ welcome: !used });
        if (used) await useSettingsStore.getState().updateSetting('first_start_done', true);
      }
      await fetchGraph();
    };
    init()
      .catch(console.error)
      // Whatever went wrong, the app is better than an empty sheet.
      .finally(() => {
        useUiStore.getState().welcome ?? useUiStore.setState({ welcome: false });
        tellCleared();
        readParts();
      });

    return () => {
      unlisten?.();
      stopChecks?.();
      stopLooking();
      stopServing();
    };
  }, []);

  return (
    <BrowserRouter>
      {/* `contents`: it only takes the app out of reach while the first start is on. */}
      <div inert={welcome !== false} className="contents">
        <Pages />
      </div>
      {welcome === null && <Cover />}
      {welcome && (
        <Suspense fallback={<Cover />}>
          <Welcome />
        </Suspense>
      )}
      <RunAlerts />
      <RightClick />
      <ConfirmDialog />
      <VoicePackDialog />
      {/* Under a page's own buttons, and clear of the Send button. */}
      <Toaster position="top-right" offset={{ top: 132, right: 24 }} closeButton />
    </BrowserRouter>
  );
}

export default App;
