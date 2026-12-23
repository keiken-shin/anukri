import { create } from 'zustand';
import type { Source } from '@/components/chat/Citations';

/**
 * The passage the reader is checking a claim against (T7.4, `ProofPair`).
 * `sources` is the ones the answer cites, in reading order, so the panel can
 * step to the next claim and its count is right.
 */
export interface Proof {
  messageId: string;
  sources: Source[];
  n: number;
  /** The sentence the reader clicked in. Not known after J or K, when the
   *  panel reads it from the page. */
  claim?: string;
}

/** The draft open beside the page; `n` is a version, else the latest. */
export interface OpenDraft {
  id: string;
  n?: number;
}

interface UiStore {
  /** The first start is on the screen. Null until it is known if this person is new. */
  welcome: boolean | null;
  searchOpen: boolean;
  graphPanelOpen: boolean;
  sidebarCollapsed: boolean;
  settingsOpen: boolean;
  settingsTab: string;
  proof: Proof | null;
  /** The quick look at the notes, and the workspace they are from. */
  notes: { projectId?: string } | null;
  draft: OpenDraft | null;
  /** The draft fills the page, for reading. */
  draftWide: boolean;

  openSearch: () => void;
  closeSearch: () => void;
  toggleSearch: () => void;
  toggleGraphPanel: () => void;
  setGraphPanelOpen: (v: boolean) => void;
  openProof: (p: Proof) => void;
  closeProof: () => void;
  openNotes: (projectId?: string) => void;
  closeNotes: () => void;
  /** Move to the claim before or after this one. Stops at the ends. */
  stepProof: (by: 1 | -1) => void;
  openDraft: (d: OpenDraft) => void;
  closeDraft: () => void;
  toggleDraftWide: () => void;
  toggleSidebar: () => void;
  openSettings: (tab?: string) => void;
  closeSettings: () => void;
  toggleSettings: () => void;
}

export const useUiStore = create<UiStore>((set) => ({
  welcome: null,
  searchOpen: false,
  graphPanelOpen: false,
  sidebarCollapsed: false,
  settingsOpen: false,
  settingsTab: 'appearance',
  proof: null,
  notes: null,
  draft: null,
  draftWide: false,

  openSearch: () => set({ searchOpen: true }),
  closeSearch: () => set({ searchOpen: false }),
  toggleSearch: () => set((state) => ({ searchOpen: !state.searchOpen })),
  // One sheet beside the page at a time. Two would squeeze the answer, which
  // is the one thing the reader must keep in view.
  toggleGraphPanel: () =>
    set((state) => (state.graphPanelOpen ? { graphPanelOpen: false } : { graphPanelOpen: true, proof: null, draft: null })),
  setGraphPanelOpen: (v) => set(v ? { graphPanelOpen: true, proof: null, draft: null } : { graphPanelOpen: false }),
  openProof: (p) => set({ proof: p, graphPanelOpen: false, draft: null }),
  openDraft: (d) => set({ draft: d, proof: null, graphPanelOpen: false }),
  closeDraft: () => set({ draft: null, draftWide: false }),
  toggleDraftWide: () => set((state) => ({ draftWide: !state.draftWide })),
  closeProof: () => set({ proof: null }),
  openNotes: (projectId) => set({ notes: { projectId } }),
  closeNotes: () => set({ notes: null }),
  stepProof: (by) =>
    set((state) => {
      const p = state.proof;
      if (!p) return {};
      const i = p.sources.findIndex((s) => s.n === p.n);
      const next = p.sources[i + by];
      return next ? { proof: { ...p, n: next.n, claim: undefined } } : {};
    }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  openSettings: (tab) => set((s) => ({ settingsOpen: true, settingsTab: tab ?? s.settingsTab })),
  closeSettings: () => set({ settingsOpen: false }),
  toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),
}));
