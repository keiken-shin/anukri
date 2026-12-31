import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Where the tabs stand, seen from the chat. */
export const PLACES = { left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom' } as const;
export type Side = keyof typeof PLACES;
export const beside = (at: Side) => at === 'left' || at === 'right';

/** The part of the page that the tabs take, until someone drags the line. */
export const FIRST_SHARE = { beside: 0.53, stacked: 0.5 };

interface PanelStore {
  /** Widths in pixels that the person chose. */
  widths: { sidebar?: number };
  setWidth: (name: 'sidebar', width: number | undefined) => void;
  at: Side;
  share: typeof FIRST_SHARE;
  setShare: (share: number | undefined) => void;
  /** The person wants to see the overview, where there is one. */
  overview: boolean;
}

/** How the window is divided. Kept over a restart. */
export const usePanelStore = create<PanelStore>()(
  persist(
    (set) => ({
      widths: {},
      setWidth: (name, width) => set((s) => ({ widths: { ...s.widths, [name]: width } })),
      at: 'right',
      share: FIRST_SHARE,
      setShare: (share) =>
        set((s) => {
          const way = beside(s.at) ? 'beside' : 'stacked';
          return { share: { ...s.share, [way]: share === undefined ? FIRST_SHARE[way] : Math.min(0.78, Math.max(0.22, share)) } };
        }),
      overview: true,
    }),
    { name: 'panel-widths' },
  ),
);
