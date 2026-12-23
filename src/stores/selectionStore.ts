import { create } from 'zustand';
import { useUiStore } from './uiStore';

interface SelectionStore {
  /** The chats that are chosen, or null when nobody is choosing. */
  ids: string[] | null;
  last: string | null;
  toggle: (id: string) => void;
  /** Everything between the last one and this one, in the order on the screen. */
  extend: (id: string, order: string[]) => void;
  clear: () => void;
}

/** Choosing several chats at once, to archive, move or delete them (T8.14). */
export const useSelectionStore = create<SelectionStore>((set, get) => ({
  ids: null,
  last: null,
  toggle: (id) => {
    const ids = get().ids ?? [];
    // What to do with them is at the bottom of the side bar.
    if (useUiStore.getState().sidebarCollapsed) useUiStore.getState().toggleSidebar();
    set({ ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id], last: id });
  },
  extend: (id, order) => {
    const { ids, last } = get();
    const [a, b] = [order.indexOf(last ?? ''), order.indexOf(id)];
    if (!ids || a < 0 || b < 0) return get().toggle(id);
    set({ ids: [...new Set([...ids, ...order.slice(Math.min(a, b), Math.max(a, b) + 1)])], last: id });
  },
  clear: () => set({ ids: null, last: null }),
}));
