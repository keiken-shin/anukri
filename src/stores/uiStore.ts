import { create } from 'zustand';
import type { MadeFile } from '@/components/chat/FileCard';
import type { Source } from '@/components/chat/Citations';
import type { Attachment } from '@/types';
import { softly } from '@/utils/softly';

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
  /** It stands behind a mark in the open draft, and is shown under it. */
  inDraft?: boolean;
}

/** The draft open beside the page; `n` is a version, else the latest. */
export interface OpenDraft {
  id: string;
  n?: number;
}

/** The file open beside the chat: one that was attached, or one an answer made. */
export type OpenFile = Pick<Attachment, 'id' | 'name' | 'picture'> & Partial<Pick<Attachment, 'type' | 'objectId'>> & { made?: MadeFile };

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
  file: OpenFile | null;
  /** Pictures over the whole window, and which one is shown. */
  pictures: { files: Attachment[]; at: number } | null;
  /** The draft or the file fills the page, for reading. */
  wide: boolean;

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
  openFile: (f: OpenFile) => void;
  closeFile: () => void;
  openPictures: (files: Attachment[], at: number) => void;
  closePictures: () => void;
  toggleWide: () => void;
  toggleSidebar: () => void;
  openSettings: (tab?: string) => void;
  closeSettings: () => void;
  toggleSettings: () => void;
}

export const useUiStore = create<UiStore>((set, get) => {
  // What opens or closes a sheet beside the page. It is there a moment later:
  // the old picture is taken first.
  const beside = (state: Partial<UiStore>) => softly(() => set(state));
  return {
  welcome: null,
  searchOpen: false,
  graphPanelOpen: false,
  sidebarCollapsed: false,
  settingsOpen: false,
  settingsTab: 'appearance',
  proof: null,
  notes: null,
  draft: null,
  file: null,
  pictures: null,
  wide: false,

  openSearch: () => set({ searchOpen: true }),
  closeSearch: () => set({ searchOpen: false }),
  toggleSearch: () => set((state) => ({ searchOpen: !state.searchOpen })),
  // One sheet beside the page at a time. Two would squeeze the answer, which
  // is the one thing the reader must keep in view.
  toggleGraphPanel: () => get().setGraphPanelOpen(!get().graphPanelOpen),
  setGraphPanelOpen: (v) => beside(v ? { graphPanelOpen: true, proof: null, draft: null, file: null } : { graphPanelOpen: false }),
  openProof: (p) => beside(p.inDraft ? { proof: p } : { proof: p, graphPanelOpen: false, draft: null, file: null }),
  openDraft: (d) => beside({ draft: d, proof: null, graphPanelOpen: false, file: null }),
  closeDraft: () => void (get().draft && beside({ draft: null, proof: null, wide: false })),
  openFile: (f) => beside({ file: f, draft: null, proof: null, graphPanelOpen: false }),
  closeFile: () => void (get().file && beside({ file: null, wide: false })),
  openPictures: (files, at) => set({ pictures: { files, at } }),
  closePictures: () => set({ pictures: null }),
  toggleWide: () => beside({ wide: !get().wide }),
  closeProof: () => void (get().proof && beside({ proof: null })),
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
  };
});
