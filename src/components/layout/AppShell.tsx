import React, { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppSidebar } from './Sidebar';
import { TitleBar } from './TitleBar';
import { ResizeHandle } from './ResizeHandle';
import { SearchDialog } from '@/components/common/SearchDialog';
import { ProofPanel } from '@/components/chat/ProofPanel';
import { FilePanel } from '@/components/files/FilePanel';
import { PictureView } from '@/components/files/PictureView';
import { NotesDialog } from '@/components/memory/NotesDialog';
import { cn } from '@/utils';
import { part } from '@/utils/softly';

// The graph editor is large, and the panel only shows on chat pages.
// The draft panel brings the Markdown reader and the compare code; it loads
// the first time a draft is opened, not with the app.
const DraftPanel = part(() => import('@/components/drafts/DraftPanel').then((m) => m.DraftPanel));
const KnowledgeGraphPanel = part(() => import('@/components/graph/KnowledgeGraphPanel').then((m) => m.KnowledgeGraphPanel));
// Settings load on first open, then stay mounted so the close animation runs.
const SettingsModal = part(() => import('@/components/settings/SettingsModal').then((m) => m.SettingsModal));
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/uiStore';
import { usePanelStore } from '@/stores/panelStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useApplyTheme } from '@/hooks/useTheme';
import { INCOGNITO } from '@/stores/composerStore';

export function AppShell() {
  const { sidebarCollapsed, toggleSidebar, graphPanelOpen } = useUiStore();
  const location = useLocation();
  const incognito = location.pathname === `/chat/${INCOGNITO}`;
  useApplyTheme(
    useSettingsStore((s) => s.settings.theme),
    useSettingsStore((s) => s.settings.accent),
    incognito,
  );
  const sidebarWidth = usePanelStore((s) => s.widths.sidebar);
  const setPanelWidth = usePanelStore((s) => s.setWidth);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const settingsUsed = React.useRef(false);
  if (settingsOpen) settingsUsed.current = true;

  // Only show the graph panel when on a chat route (the workspace has its own graph tab)
  const showPanel = location.pathname.startsWith('/chat');
  // An incognito chat adds nothing to the graph.
  const showGraph = showPanel && !incognito;
  const showDraft = showPanel || /^\/(drafts|workspaces\/)/.test(location.pathname);
  // A draft set to fill the page takes the page's place, until it is closed
  // or set back beside it.
  const draftOpen = useUiStore((s) => s.draft !== null);
  const file = useUiStore((s) => s.file);
  // A file belongs to its chat. Here and not in the panel, which starts when a
  // file opens and would close it at once.
  React.useEffect(() => useUiStore.getState().closeFile(), [location.pathname]);
  const showFile = file !== null && (showPanel || location.pathname.startsWith('/workspaces/'));
  const panelFills = useUiStore((s) => s.wide) && ((draftOpen && showDraft) || showFile);

  return (
    <TooltipProvider delayDuration={300}>
      {/* The desk: one ground across the whole window. The title bar sits on
          it and carries the brand, so the mark and the window buttons share a
          line. Everything under the bar is a sheet resting on the desk, and
          the gaps between the sheets are the desk showing through. */}
      <div className="flex h-screen flex-col overflow-hidden bg-background">
        <TitleBar showGraphToggle={showGraph} />

        <SidebarProvider
          open={!sidebarCollapsed}
          onOpenChange={(open) => {
            if (open === sidebarCollapsed) toggleSidebar();
          }}
          style={{ '--sidebar-width': sidebarWidth ? `min(${sidebarWidth}px, 30vw)` : '15rem' } as React.CSSProperties}
          className="min-h-0 flex-1 overflow-hidden"
        >
          <AppSidebar />

          {/* The sidebar brings its own 8px of desk on every side, so the page
              only adds the three sides the sidebar does not cover. `min-w-0`:
              a flex item is never narrower than its content by default, so
              one long line of code in a page widened the whole app past the
              window, and the part off screen could not be reached. */}
          <div data-stage="page" className="relative flex min-h-0 min-w-0 flex-1 gap-2 p-2 pl-0">
            {!sidebarCollapsed && (
              <ResizeHandle
                label="Resize: side bar"
                side="left"
                min={200}
                max={() => window.innerWidth * 0.3}
                measure={() => document.querySelector<HTMLElement>('[data-slot=sidebar-container]')!.offsetWidth}
                onWidth={(w) => setPanelWidth('sidebar', w)}
                className="-left-2"
              />
            )}
            <main className={cn('soft-sheet relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm', panelFills && 'hidden')}>
              {/* Every page scrolls by itself: see `Page`. */}
              <div className="soft-words min-h-0 flex-1">
                {/* Only for a page that is opened before its file is read (`part`). */}
                <Suspense fallback={null}>
                  <Outlet />
                </Suspense>
              </div>
            </main>

            {/* The graph is a sheet only while it is open. Closed, it is the
                one button in the title bar, not a strip of empty panel. */}
            {showGraph && graphPanelOpen && (
              <Suspense fallback={null}>
                <KnowledgeGraphPanel />
              </Suspense>
            )}

            {/* The passage behind the claim the reader clicked. It takes the
                same place as the graph, and the store never opens both. */}
            {showPanel && <ProofPanel />}

            {/* An attached file. A new key for each, so nothing of the last one stays. */}
            {showFile && <FilePanel key={file.id} />}

            {/* A draft: on a chat, in a workspace, and in the library. Same slot again. */}
            {showDraft && draftOpen && (
              <Suspense fallback={null}>
                <DraftPanel />
              </Suspense>
            )}
          </div>

          <SearchDialog />
          <NotesDialog />
          <PictureView />
          {settingsUsed.current && (
            <Suspense fallback={null}>
              <SettingsModal />
            </Suspense>
          )}
        </SidebarProvider>
      </div>
    </TooltipProvider>
  );
}
