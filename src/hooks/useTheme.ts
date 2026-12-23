import { useEffect, useSyncExternalStore } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { AccentSetting, ThemeSetting } from '@/types';

const media = window.matchMedia('(prefers-color-scheme: dark)');
const watch = (then: () => void) => {
  media.addEventListener('change', then);
  return () => media.removeEventListener('change', then);
};

/** Is it dark now? "system" follows the OS, live. */
export function useDark(theme: ThemeSetting): boolean {
  const system = useSyncExternalStore(watch, () => media.matches);
  return theme === 'dark' || (theme === 'system' && system);
}

/**
 * Applies the theme setting: the `dark` class on <html> for the app, and the
 * window theme for the native title bar.
 * An incognito chat is dark in both, and has the class `incognito` too.
 * The accent goes on <html> as `data-accent`; index.css maps it to colors.
 */
export function useApplyTheme(theme: ThemeSetting, accent: AccentSetting, incognito: boolean) {
  const dark = useDark(theme) || incognito;

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('incognito', incognito);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }, [dark, incognito]);

  useEffect(() => {
    getCurrentWindow()
      .setTheme(theme === 'system' ? null : theme)
      .catch((e) => console.error('Failed to set window theme:', e));
  }, [theme]);
}
