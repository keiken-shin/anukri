import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { RightClick } from '@/components/common/RightClick';
import { CUSTOM_TITLE_BAR, WindowButtons } from '@/components/layout/TitleBar';
import { TabsPane } from '@/components/tabs/TabsPane';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useTabKeys } from '@/hooks/useTabKeys';
import { useApplyTheme } from '@/hooks/useTheme';
import { followMainWindow } from '@/services/ownWindow';
import { useThings } from '@/services/things';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';

followMainWindow();

/** The window that holds only the tabs. */
export default function TabsWindow() {
  const { theme, accent } = useSettingsStore((s) => s.settings);
  const place = useUiStore((s) => s.place);
  const incognito = useThings((s) => s.incognito) && place === '/chat/incognito';
  useApplyTheme(theme, accent, incognito);
  useTabKeys(place);
  const title = useThings((s) => (s.incognito ? 'Incognito chat' : s.title));
  useEffect(() => void (document.title = title || 'Anukri'), [title]);
  return (
    <MemoryRouter>
      <TooltipProvider>
        <div className="flex h-screen bg-card text-foreground">
          <TabsPane className="flex-1 rounded-none border-0 shadow-none" end={CUSTOM_TITLE_BAR ? <WindowButtons /> : <span className="w-1" />} />
        </div>
        <RightClick />
        <ConfirmDialog />
        <Toaster position="top-right" offset={{ top: 116, right: 16 }} closeButton />
      </TooltipProvider>
    </MemoryRouter>
  );
}
