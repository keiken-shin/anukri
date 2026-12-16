import React from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppSidebar } from './Sidebar';
import { SearchDialog } from '@/components/common/SearchDialog';
import { KnowledgeGraphPanel } from '@/components/graph/KnowledgeGraphPanel';
import { SettingsModal } from '@/components/settings/SettingsModal';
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

        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
          <div className="flex-1 overflow-y-auto">
            <Outlet />
          </div>
        </main>

        {/* Right: Knowledge Graph Panel (chat only) */}
        {showPanel && <KnowledgeGraphPanel />}

        <SearchDialog />
        <SettingsModal />
      </SidebarProvider>
    </TooltipProvider>
  );
}
