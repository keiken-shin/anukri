import React, { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppSidebar } from './Sidebar';
import { TitleBar } from './TitleBar';
import { ResizeHandle } from './ResizeHandle';
import { SearchDialog } from '@/components/common/SearchDialog';
import { Grip } from './Grip';
import { Overview, useOverviewShown } from '@/components/chat/Overview';
import { TabsPane } from '@/components/tabs/TabsPane';
import { PictureView } from '@/components/files/PictureView';
import { NotesDialog } from '@/components/memory/NotesDialog';
import { cn } from '@/utils';
import { part } from '@/utils/softly';

// Settings load on first open, then stay mounted so the close animation runs.
const SettingsModal = part(() => import('@/components/settings/SettingsModal').then((m) => m.SettingsModal));
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { hasTabs, isChat, paneShown, useUiStore } from '@/stores/uiStore';
import { beside, usePanelStore } from '@/stores/panelStore';
import { useTabKeys } from '@/hooks/useTabKeys';
import { useSettingsStore } from '@/stores/settingsStore';
import { useApplyTheme } from '@/hooks/useTheme';
import { INCOGNITO } from '@/stores/composerStore';

export function AppShell() {
  const { sidebarCollapsed, toggleSidebar } = useUiStore();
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

  // The tabs belong to the page. Set before it is drawn, or it would show the ones of the last page.
  const { pathname } = location;
  React.useLayoutEffect(() => useUiStore.getState().setPlace(pathname), [pathname]);
  const here = useUiStore((s) => s.place === pathname);
  const tabsOpen = useUiStore(paneShown) && here && hasTabs(pathname);
  const wide = useUiStore((s) => s.wide) && tabsOpen;
  const overview = useOverviewShown() && here && isChat(pathname);
  const at = usePanelStore((s) => s.at);
  const share = usePanelStore((s) => s.share[beside(at) ? 'beside' : 'stacked']);
  useTabKeys(pathname);

  // Room for the chat, the tabs and the overview side by side.
  const stage = React.useRef<HTMLDivElement>(null);
  const [low, setLow] = React.useState(false);
  React.useLayoutEffect(() => {
    const look = () => {
      const { clientWidth, clientHeight } = stage.current!;
      const roomy = clientWidth >= 1240;
      if (roomy !== useUiStore.getState().roomy) useUiStore.setState({ roomy });
      setLow(clientHeight < 720);
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(stage.current!);
    return () => watch.disconnect();
  }, []);

  return (
    <TooltipProvider delayDuration={300}>
      {/* The desk: one ground across the whole window. The title bar sits on
          it and carries the brand, so the mark and the window buttons share a
          line. Everything under the bar is a sheet resting on the desk, and
          the gaps between the sheets are the desk showing through. */}
      <div className="flex h-screen flex-col overflow-hidden bg-background">
        <TitleBar chat={isChat(pathname)} />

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
          <div ref={stage} data-stage="page" className="relative flex min-h-0 min-w-0 flex-1 gap-2 p-2 pl-0">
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
            {/* The page and its tabs, which stand on one of its four sides. */}
            <div className={cn('flex min-h-0 min-w-0 flex-1', { left: 'flex-row-reverse', right: '', top: 'flex-col-reverse', bottom: 'flex-col' }[at])}>
              <main
                // Little height is left: the message box is one row.
                data-low={(tabsOpen && !beside(at) && low) || undefined}
                style={{ flex: tabsOpen ? `${1 - share} 1 0` : '1 1 0' }}
                className={cn('group/page soft-sheet relative flex min-w-65 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm', beside(at) ? 'min-h-0' : 'min-h-53', wide && 'hidden')}
              >
                {/* Every page scrolls by itself: see `Page`. */}
                <div className="soft-words min-h-0 flex-1">
                  {/* Only for a page that is opened before its file is read (`part`). */}
                  <Suspense fallback={null}>
                    <Outlet />
                  </Suspense>
                </div>
              </main>
              {tabsOpen && !wide && <Grip />}
              {tabsOpen && <TabsPane style={{ flex: wide ? '1 1 0' : `${share} 1 0` }} className={beside(at) ? 'min-w-75' : 'min-h-53'} />}
            </div>

            {/* Beside the tabs where there is room, else in their place. They never cover each other. */}
            {overview && <Overview />}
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
