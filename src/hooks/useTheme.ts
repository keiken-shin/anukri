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
 * The accent goes on <html> as `data-accent`; index.css maps it to colors.
 */
export function useApplyTheme(theme: ThemeSetting, accent: AccentSetting) {
  const dark = useDark(theme);

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }, [dark]);

  useEffect(() => {
    getCurrentWindow()
      .setTheme(theme === 'system' ? null : theme)
      .catch((e) => console.error('Failed to set window theme:', e));
  }, [theme]);
}
