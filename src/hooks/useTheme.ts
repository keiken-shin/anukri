import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useSettingsStore } from '@/stores/settingsStore';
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
 * An incognito chat keeps the theme. The class `incognito` makes it a little darker and grayer.
 * The accent goes on <html> as `data-accent`; index.css maps it to colors.
 */
export function useApplyTheme(theme: ThemeSetting, accent: AccentSetting, incognito: boolean) {
  const dark = useDark(theme);

  const drawn = useRef(false);
  const loaded = useSettingsStore((s) => s.loaded);

  useEffect(() => {
    // Until the settings are read, light.js knows better.
    if (!loaded) return;
    localStorage.setItem('anukri-theme', theme);
    const paint = () => {
      const { classList, dataset, style } = document.documentElement;
      dataset.accent = accent;
      classList.toggle('dark', dark);
      classList.toggle('incognito', incognito);
      style.colorScheme = dark ? 'dark' : 'light';
    };
    // The light goes on and off softly. Not at the start, and not under the
    // film of the first start, which does this by itself.
    if (!drawn.current || !document.startViewTransition || document.querySelector('[data-stage]')?.closest('[inert]')) paint();
    else document.startViewTransition(paint).ready.catch(() => {});
    drawn.current = true;
  }, [accent, dark, incognito, theme, loaded]);

  useEffect(() => {
    getCurrentWindow()
      .setTheme(theme === 'system' ? null : theme)
      .catch((e) => console.error('Failed to set window theme:', e));
  }, [theme]);
}
