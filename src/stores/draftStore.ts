import { create } from 'zustand';

/** A draft as the Rust store returns it (`core::drafts::Draft`). */
export interface Draft {
  id: string;
  origin_session_id: string | null;
  origin_title: string | null;
  project_id: string | null;
  kind: string;
  title: string;
  language: string | null;
  latest: number;
  latest_change: string;
  /** The start of the newest version, for its picture in the list. */
  excerpt: string;
  created_at: string;
  updated_at: string;
}

/** One version (`core::drafts::Version`). */
export interface DraftVersion {
  id: string;
  draft_id: string;
  n: number;
  content: string;
  change: string;
  made_by: 'model' | 'you';
  session_id: string | null;
  message_id: string | null;
  sources: string | null;
  created_at: string;
}

/**
 * A counter per draft, bumped when a run writes a new version, so whatever
 * shows that draft knows to read it again.
 */
interface DraftStore {
  revision: Record<string, number>;
  bump: (draftId: string) => void;
  /** Text typed into a draft and not saved yet: closing the tab, or moving it to another window, must not lose it (T7.11). */
  unsaved: Record<string, string>;
  type: (draftId: string, text: string | null) => void;
}

export const useDraftStore = create<DraftStore>((set) => ({
  revision: {},
  bump: (draftId) => set((s) => ({ revision: { ...s.revision, [draftId]: (s.revision[draftId] ?? 0) + 1 } })),
  unsaved: {},
  type: (draftId, text) =>
    set(({ unsaved: { [draftId]: _, ...rest } }) => ({ unsaved: text === null ? rest : { ...rest, [draftId]: text } })),
}));
