import { useEffect } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { ThemeSetting } from '@/types';

/**
 * Applies the theme setting: the `dark` class on <html> for the app, and the
 * window theme for the native title bar. "system" follows the OS, live.
 */
export function useApplyTheme(theme: ThemeSetting) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    };
    apply();
    getCurrentWindow()
      .setTheme(theme === 'system' ? null : theme)
      .catch((e) => console.error('Failed to set window theme:', e));
    if (theme !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
}
