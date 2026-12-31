import { useEffect } from 'react';
import { hasTabs, isChat, tabsHere, useUiStore } from '@/stores/uiStore';
import { useOverviewShown } from '@/components/chat/Overview';

/** The keys for the tabs, in this window and in the one of their own. */
export function useTabKeys(path: string) {
  const shown = useOverviewShown();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUiStore.getState();
      // Not under a window of the app that asks for something.
      if (e.defaultPrevented || !hasTabs(path) || document.querySelector('[role=dialog], [role=alertdialog]')) return;
      const { pane } = tabsHere(ui);
      const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
      const chat = isChat(path);
      if (ctrl && e.shiftKey && e.code === 'Backslash' && pane && !ui.own) ui.toggleWide();
      else if (ctrl && e.shiftKey && chat && e.code === 'KeyO') ui.toggleOverview(shown);
      else if (ctrl && e.shiftKey && chat && e.code === 'KeyB') ui.toggleTabs();
      else if (ctrl && e.shiftKey && chat && e.code === 'KeyN') ui.openTab('notes');
      else if (ctrl && e.shiftKey && chat && e.code === 'KeyG' && !path.endsWith('/incognito')) ui.openTab('graph');
      else if (ctrl && !e.shiftKey && chat && e.code === 'KeyT') ui.openTab('new');
      // From the whole page back beside the chat.
      else if (e.key === 'Escape' && ui.wide && pane && !document.querySelector('[role=menu], [role=listbox]')) ui.toggleWide();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [path, shown]);
}
