import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useComposerStore } from './composerStore';
import { useVoiceStore } from './voiceStore';
import { insertWords } from '@/utils/insertWords';

/** A forgotten microphone stops by itself. Must match `LONGEST` in dictate.rs. */
const LONGEST = 600;
/** How many bars show how loud you are. */
const BARS = 48;

interface DictationStore {
  /** The message box you talk to, by its key. One at a time. */
  key: string | null;
  state: 'starting' | 'listening' | 'writing';
  secs: number;
  levels: number[];
  /** What you said so far. It can still change, and needs an NVIDIA card. */
  words: string;
  error: { key: string; text: string } | null;

  start: (key: string) => Promise<void>;
  /**
   * Close the microphone and write the words in the box: at `cursor`, or at
   * the end when that box is not on screen any more. Gives where they end.
   */
  finish: (cursor: () => number | null) => Promise<number | null>;
  cancel: () => Promise<void>;
  clearError: () => void;
}

const REST = { key: null, state: 'starting', secs: 0, levels: [], words: '' } as const;

export const useDictationStore = create<DictationStore>((set, get) => ({
  ...REST,
  levels: [],
  error: null,

  start: async (key) => {
    if (get().key !== null) return;
    set({ error: null });
    // The microphone must not open by itself when a download ends, so without
    // the pack this only asks for it.
    if (!(await useVoiceStore.getState().here())) return;
    set({ ...REST, levels: [], key });
    try {
      await invoke('dictate_start');
      // Cancelled while it was opening.
      if (get().key !== key) await invoke('dictate_stop', { keep: false });
      else set({ state: 'listening' });
    } catch (e) {
      if (get().key === key) set({ ...REST, levels: [], error: { key, text: String(e) } });
    }
  },

  finish: async (cursor) => {
    const { key, state } = get();
    if (key === null || state !== 'listening') return null;
    set({ state: 'writing' });
    try {
      const words = await invoke<string | null>('dictate_stop', { keep: true }).catch((e) => {
        // Better the words that were on screen than none.
        const shown = get().words;
        if (!shown) throw e;
        return shown;
      });
      if (!words || get().key !== key) return null;
      let end = 0;
      useComposerStore.getState().update(key, (box) => {
        const next = insertWords(box.value, cursor() ?? box.value.length, words);
        end = next.end;
        return { value: next.value };
      });
      return end;
    } catch (e) {
      set({ error: { key, text: String(e) } });
      return null;
    } finally {
      if (get().key === key) set({ ...REST, levels: [] });
    }
  },

  cancel: async () => {
    if (get().key === null) return;
    set({ ...REST, levels: [] });
    await invoke('dictate_stop', { keep: false });
  },

  clearError: () => set({ error: null }),
}));

// The page was loaded again while the microphone was open: nobody is there to close it.
void invoke('dictate_stop', { keep: false });

void listen<{ secs: number; level: number }>('dictating', ({ payload }) => {
  const s = useDictationStore.getState();
  if (s.state !== 'listening') return;
  useDictationStore.setState({ secs: payload.secs, levels: [...s.levels, payload.level].slice(-BARS) });
  if (payload.secs >= LONGEST - 1) void s.finish(() => null);
});

void listen<string>('dictated', ({ payload }) => {
  if (useDictationStore.getState().key !== null) useDictationStore.setState({ words: payload });
});
