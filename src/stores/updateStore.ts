import { check, type Update } from '@tauri-apps/plugin-updater';
import { invoke } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { useConfirmStore } from './confirmStore';
import { useSettingsStore } from './settingsStore';
import { useUiStore } from './uiStore';

/**
 * A newer Anukri: look for it on GitHub, get it, and start again with it.
 *
 * Tauri's updater does the work. It takes only a file that is signed with the
 * key of the maker (`plugins.updater.pubkey` in tauri.conf.json), so a changed
 * file from somewhere else is refused.
 */
interface UpdateStore {
  /** `none`: this is the newest one. */
  step: 'idle' | 'looking' | 'none' | 'there' | 'getting' | 'ready' | 'closing';
  version: string;
  notes: string;
  /** From 0 to 1, while it is coming in. */
  part: number;
  error: string | null;

  look: () => Promise<void>;
  get: () => Promise<void>;
  /** Close, put the new version in, and open again. Asks first. */
  restart: () => Promise<void>;
}

let update: Update | null = null;

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  step: 'idle',
  version: '',
  notes: '',
  part: 0,
  error: null,

  look: async () => {
    if (!['idle', 'none', 'there'].includes(get().step)) return;
    set({ step: 'looking', error: null });
    try {
      update = await check({ timeout: 20_000 });
      set(update ? { step: 'there', version: update.version, notes: update.body ?? '' } : { step: 'none' });
    } catch (e) {
      console.warn('[update]', e);
      set({ step: 'idle', error: 'Anukri could not find out if there is a new version. Try again later.' });
    }
  },

  get: async () => {
    if (!update || get().step !== 'there') return;
    set({ step: 'getting', part: 0, error: null });
    let got = 0;
    let size = 0;
    try {
      await update.download((e) => {
        if (e.event === 'Started') size = e.data.contentLength ?? 0;
        if (e.event === 'Progress') got += e.data.chunkLength;
        if (size) set({ part: Math.min(1, got / size) });
      });
      set({ step: 'ready' });
    } catch (e) {
      console.warn('[update]', e);
      set({ step: 'there', error: 'The new version did not arrive whole. Try again.' });
    }
  },

  restart: async () => {
    if (!update || get().step !== 'ready') return;
    const busy = (await invoke<string[]>('active_runs').catch(() => [])).length > 0;
    const yes = await useConfirmStore.getState().confirm({
      title: `Restart with version ${get().version}?`,
      message: `${busy ? 'An answer is still being written, and it stops. ' : ''}Anukri closes, and opens again a moment later. Your chats, documents and models stay.`,
      confirmText: 'Restart',
      cancelText: 'Later',
      kind: 'info',
    });
    if (!yes) return;
    set({ step: 'closing', error: null });
    try {
      await update.install();
    } catch (e) {
      console.warn('[update]', e);
      set({ step: 'ready', error: 'The new version could not start. Try again, or get it from the website.' });
    }
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const byItself = () => {
  const { settings, loaded } = useSettingsStore.getState();
  // Not while the app is being built, and not before the person could say no.
  if (!import.meta.env.DEV && loaded && settings.look_for_updates && useUiStore.getState().welcome === false) void useUpdateStore.getState().look();
};

/** Looks a little after the start, and then once a day. Gives back what stops it. */
export function lookByItself() {
  const first = setTimeout(byItself, 8_000);
  const daily = setInterval(byItself, DAY);
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
