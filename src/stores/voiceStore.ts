import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';

/** The state of the voice pack (`VoicePack` in core/voice.rs). */
export interface VoicePack {
  ready: boolean;
  supported: boolean;
  getting: boolean;
  got: number;
  size: number;
  /** It runs on the NVIDIA card. */
  fast: boolean;
}

interface VoiceStore {
  pack: VoicePack | null;
  open: boolean;
  /** The recording that waits for the pack. */
  waitsFor: string | null;
  error: string | null;
  /** How far each recording is, by object id. */
  reading: Record<string, { taking: boolean; done: number }>;

  refresh: () => Promise<VoicePack>;
  /** True once Anukri can listen. Asks for the pack when it is not here. */
  ensure: (name: string) => Promise<boolean>;
  /** Is the pack here? When not, asks for it, and leaves it at that. */
  here: () => Promise<boolean>;
  get: () => Promise<void>;
  /** Close the window. While the pack comes in, the files go on waiting. */
  close: () => void;
  stop: () => Promise<void>;
  remove: () => Promise<void>;
}

let waiting: ((ready: boolean) => void)[] = [];
const answer = (ready: boolean) => {
  waiting.forEach((r) => r(ready));
  waiting = [];
  useVoiceStore.setState({ waitsFor: null });
};

export const useVoiceStore = create<VoiceStore>((set, get) => ({
  pack: null,
  open: false,
  waitsFor: null,
  error: null,
  reading: {},

  refresh: async () => {
    const pack = await invoke<VoicePack>('voice_pack');
    set({ pack });
    return pack;
  },

  ensure: async (name) => {
    const pack = await get().refresh();
    if (pack.ready) return true;
    set({ open: true, waitsFor: name, ...(pack.getting ? {} : { error: null }) });
    return new Promise((resolve) => waiting.push(resolve));
  },

  here: async () => {
    const pack = await get().refresh();
    if (!pack.ready) set({ open: true, ...(pack.getting ? {} : { error: null }) });
    return pack.ready;
  },

  get: async () => {
    set((s) => ({ error: null, pack: s.pack && { ...s.pack, getting: true } }));
    try {
      const pack = await invoke<VoicePack>('voice_pack_get');
      const seen = get().open;
      set({ pack, open: false });
      if (!seen || waiting.length === 0) toast.success('The voice pack is ready', { description: 'Anukri can now write what you say, and read videos and recordings.' });
      answer(true);
    } catch (e) {
      await get().refresh();
      // Stopped by the person: nothing to explain.
      if (String(e) === 'Stopped.') {
        if (!get().open) answer(false);
        return;
      }
      set((s) => ({ error: String(e), open: s.open || waiting.length > 0 }));
    }
  },

  close: () => {
    set({ open: false });
    if (!get().pack?.getting) answer(false);
  },

  stop: async () => {
    await invoke('voice_pack_stop');
  },

  remove: async () => {
    set({ pack: await invoke<VoicePack>('voice_pack_remove') });
  },
}));

void listen<VoicePack>('voice-pack', (e) => useVoiceStore.setState({ pack: e.payload }));
void listen<{ object_id: string; taking: boolean; done: number }>('reading', (e) =>
  useVoiceStore.setState((s) => ({ reading: { ...s.reading, [e.payload.object_id]: e.payload } })),
);

/** "Listening 42%": what a recording being read is doing, or waits for. */
export function useListening(objectId: string): string {
  const at = useVoiceStore((s) => s.reading[objectId]);
  const pack = useVoiceStore((s) => (s.pack?.getting ? Math.floor((s.pack.got / s.pack.size) * 100) : null));
  if (!at) return pack === null ? 'Waiting' : `Voice pack ${pack}%`;
  return `${at.taking ? 'Taking the sound' : 'Listening'} ${Math.round(at.done * 100)}%`;
}

export function inSize(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}
