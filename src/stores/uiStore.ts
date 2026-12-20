import { create } from 'zustand';
import type { Source } from '@/components/chat/Citations';

/**
 * The passage the reader is checking a claim against (T7.4, `ProofPair`).
 * `sources` is the whole list the answer was given, so the panel can step to
 * the next claim without going back to the message.
 */
export interface Proof {
  messageId: string;
  sources: Source[];
  n: number;
}

interface UiStore {
  searchOpen: boolean;
  graphPanelOpen: boolean;
  sidebarCollapsed: boolean;
  settingsOpen: boolean;
  proof: Proof | null;

  openSearch: () => void;
  closeSearch: () => void;
  toggleSearch: () => void;
  toggleGraphPanel: () => void;
  setGraphPanelOpen: (v: boolean) => void;
  openProof: (p: Proof) => void;
  closeProof: () => void;
  /** Move to the claim before or after this one. Stops at the ends. */
  stepProof: (by: 1 | -1) => void;
  toggleSidebar: () => void;
  openSettings: () => void;
  closeSettings: () => void;
  toggleSettings: () => void;
}

export const useUiStore = create<UiStore>((set) => ({
  searchOpen: false,
  graphPanelOpen: false,
  sidebarCollapsed: false,
  settingsOpen: false,
  proof: null,

  openSearch: () => set({ searchOpen: true }),
  closeSearch: () => set({ searchOpen: false }),
  toggleSearch: () => set((state) => ({ searchOpen: !state.searchOpen })),
  // One sheet beside the page at a time. Two would squeeze the answer, which
  // is the one thing the reader must keep in view.
  toggleGraphPanel: () => set((state) => (state.graphPanelOpen ? { graphPanelOpen: false } : { graphPanelOpen: true, proof: null })),
  setGraphPanelOpen: (v) => set(v ? { graphPanelOpen: true, proof: null } : { graphPanelOpen: false }),
  openProof: (p) => set({ proof: p, graphPanelOpen: false }),
  closeProof: () => set({ proof: null }),
  stepProof: (by) =>
    set((state) => {
      const p = state.proof;
      if (!p) return {};
      const i = p.sources.findIndex((s) => s.n === p.n);
      const next = p.sources[i + by];
      return next ? { proof: { ...p, n: next.n } } : {};
    }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),
}));
