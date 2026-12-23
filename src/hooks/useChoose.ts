import type { MouseEvent } from 'react';
import { useSelectionStore } from '@/stores/selectionStore';

/**
 * How a chat's row takes part in choosing several (T8.14). Ctrl and a click
 * starts it, or "Select" in the row's menu; then a click chooses, and Shift
 * and a click chooses all between.
 */
export function useChoose() {
  const ids = useSelectionStore((s) => s.ids);
  return {
    choosing: ids !== null,
    chosen: (id: string) => (ids ? ids.includes(id) : undefined),
    click: (id: string, open: () => void) => (e: MouseEvent) => {
      const { toggle, extend } = useSelectionStore.getState();
      if (e.shiftKey && ids) {
        const list = (e.currentTarget as HTMLElement).closest('[data-chats]') ?? document;
        extend(id, [...list.querySelectorAll<HTMLElement>('[data-chat]')].map((el) => el.dataset.chat!));
      } else if (ids || e.ctrlKey || e.metaKey) toggle(id);
      else open();
    },
  };
}
