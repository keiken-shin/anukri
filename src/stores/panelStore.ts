import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type PanelName = 'sidebar' | 'draft' | 'source' | 'file' | 'graph';

interface PanelStore {
  /** Widths in pixels that the person chose. A panel that is not here has its own first width. */
  widths: Partial<Record<PanelName, number>>;
  setWidth: (name: PanelName, width: number | undefined) => void;
}

/** How wide the side panels are. Kept over a restart. */
export const usePanelStore = create<PanelStore>()(
  persist(
    (set) => ({
      widths: {},
      setWidth: (name, width) => set((s) => ({ widths: { ...s.widths, [name]: width } })),
    }),
    { name: 'panel-widths' },
  ),
);
