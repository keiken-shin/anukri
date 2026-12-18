import React, { Suspense, lazy } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppSidebar } from './Sidebar';
import { CUSTOM_TITLE_BAR, TitleBar } from './TitleBar';
import { SearchDialog } from '@/components/common/SearchDialog';

// The graph editor is large, and the panel only shows on chat pages.
const KnowledgeGraphPanel = lazy(() =>
  import('@/components/graph/KnowledgeGraphPanel').then((m) => ({ default: m.KnowledgeGraphPanel }))
);
// Settings load on first open, then stay mounted so the close animation runs.
const SettingsModal = lazy(() =>
  import('@/components/settings/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/uiStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useApplyTheme } from '@/hooks/useTheme';

export function AppShell() {
  const { sidebarCollapsed, toggleSidebar } = useUiStore();
  useApplyTheme(
    useSettingsStore((s) => s.settings.theme),
    useSettingsStore((s) => s.settings.accent),
  );
  const location = useLocation();
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const settingsUsed = React.useRef(false);
  if (settingsOpen) settingsUsed.current = true;

  // Only show the graph panel when on a chat route (the workspace has its own graph tab)
  const showPanel = location.pathname.startsWith('/chat');

  return (
    <TooltipProvider delayDuration={300}>
      <SidebarProvider
        open={!sidebarCollapsed}
        onOpenChange={(open) => {
          if (open === sidebarCollapsed) toggleSidebar();
        }}
        style={{ '--sidebar-width': '15rem' } as React.CSSProperties}
        className="h-screen overflow-hidden"
      >
        <AppSidebar />

        {/* The title bar spans the page and the graph panel, so the window
            buttons sit in the window's top-right corner. */}
        <div className="flex min-w-0 flex-1 flex-col bg-background">
          {CUSTOM_TITLE_BAR && <TitleBar />}
          <div className="flex min-h-0 flex-1">
            <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto">
                {/* Pages load on first visit (App.tsx). Loading is from disk and
                    takes a moment, so nothing is drawn meanwhile, not a spinner. */}
                <Suspense fallback={null}>
                  <Outlet />
                </Suspense>
              </div>
            </main>

            {/* Right: Knowledge Graph Panel (chat only) */}
            {showPanel && (
              <Suspense fallback={null}>
                <KnowledgeGraphPanel />
              </Suspense>
            )}
          </div>
        </div>

        <SearchDialog />
        {settingsUsed.current && (
          <Suspense fallback={null}>
            <SettingsModal />
          </Suspense>
        )}
      </SidebarProvider>
    </TooltipProvider>
  );
}
