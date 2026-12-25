import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { AppSettings } from '@/types';

const DEFAULT_SETTINGS: AppSettings = {
  ollama_host: 'http://127.0.0.1:11434',
  ollama_num_ctx: 32768,
  auto_remember: true,
  show_graph_panel: true,
  anonymous_telemetry: false,
  theme: 'system',
  accent: 'neel',
  extraction_model: '',
  default_model: '',
  default_persona_id: 'default-assistant',
  dictation_language: 'auto',
  microphone: '',
  user_name: '',
  ask_name: true,
  first_start_done: false,
  look_for_updates: true,
  // A quiet page. What else it shows is chosen on the page itself.
  start_cat: true,
  start_ideas: false,
  start_chats: false,
  start_drafts: false,
  start_workspaces: false,
};

interface SettingsStore {
  settings: AppSettings;
  loading: boolean;
  /** Read once, or tried to. Before that these are only the defaults. */
  loaded: boolean;

  fetchSettings: () => Promise<void>;
  updateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>;
}

export const useSettingsStore = create<SettingsStore>((set) => ({
  settings: DEFAULT_SETTINGS,
  loading: false,
  loaded: false,

  fetchSettings: async () => {
    set({ loading: true });
    try {
      const rawSettings = await invoke<{ key: string; value: string }[]>('get_settings');
      const settings = { ...DEFAULT_SETTINGS };
      for (const s of rawSettings) {
        const key = s.key as keyof AppSettings;
        if (key in settings) {
          const val = s.value;
          // Parse booleans and numbers
          if (typeof settings[key] === 'boolean') {
            (settings as Record<string, unknown>)[key] = val === 'true';
          } else if (typeof settings[key] === 'number') {
            (settings as Record<string, unknown>)[key] = Number(val);
          } else {
            (settings as Record<string, unknown>)[key] = val;
          }
        }
      }
      // Older installs stored "paper-light", the only theme there was, never
      // chosen by the user. Anything unknown follows the system.
      if (!['system', 'light', 'dark'].includes(settings.theme)) settings.theme = 'system';
      if (!['neel', 'peacock', 'graphite'].includes(settings.accent)) settings.accent = 'neel';
      set({ settings, loading: false, loaded: true });
    } catch (e) {
      console.error('Failed to fetch settings:', e);
      set({ loading: false, loaded: true });
    }
  },

  updateSetting: async (key, value) => {
    const stringValue = typeof value === 'boolean' ? String(value) : String(value);
    await invoke('set_setting', { key, value: stringValue });
    set((state) => ({
      settings: { ...state.settings, [key]: value },
    }));
  },
}));
