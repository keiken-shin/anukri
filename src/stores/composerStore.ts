import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Attachment } from '@/types';

/** One message box: what is typed and attached but not sent yet. */
export interface Box {
  value: string;
  attachments: Attachment[];
  /** Documents still being read, by attachment id: null while reading, the
   *  reason when reading failed. Sending waits until this is empty. */
  reading: Record<string, string | null>;
}

const EMPTY: Box = { value: '', attachments: [], reading: {} };

/** The box of an incognito chat, and its place: `/chat/incognito`. */
export const INCOGNITO = 'incognito';

/** Which box this is: a chat's own, a project page's, or the new chat's. */
export function boxKey(sessionId?: string | null, projectId?: string | null): string {
  return sessionId || (projectId ? `project:${projectId}` : '');
}

interface ComposerStore {
  boxes: Record<string, Box>;
  /** Asks the box on screen to take the cursor, and to open the file window. */
  ask: { attach: boolean } | null;

  update: (key: string, change: (box: Box) => Partial<Box>) => void;
  clear: (key: string) => void;
  /** Put starter text in a box without losing what is already typed there. */
  suggest: (key: string, text: string, attach: boolean) => void;
  focus: () => void;
}

/**
 * T9.37. The message box used to keep its text itself, so opening another page
 * threw it away. It lives here now, one per chat. The text is also kept over a
 * restart; attachments are not, because Rust deletes unsent files at startup.
 */
export const useComposerStore = create<ComposerStore>()(
  persist(
    (set) => ({
      boxes: {},
      ask: null,
      update: (key, change) =>
        set((s) => {
          const box = s.boxes[key] ?? EMPTY;
          return { boxes: { ...s.boxes, [key]: { ...box, ...change(box) } } };
        }),
      clear: (key) => set(({ boxes: { [key]: _, ...rest } }) => ({ boxes: rest })),
      suggest: (key, text, attach) =>
        set((s) => {
          const box = s.boxes[key] ?? EMPTY;
          const value = box.value.trim() && box.value !== text ? `${box.value.trimEnd()}\n${text}` : text;
          return { boxes: { ...s.boxes, [key]: { ...box, value } }, ask: { attach } };
        }),
      focus: () => set({ ask: { attach: false } }),
    }),
    {
      name: 'anukri-unsent',
      partialize: (s) => ({
        boxes: Object.fromEntries(
          Object.entries(s.boxes)
            .filter(([k, b]) => k !== INCOGNITO && b.value.trim())
            .map(([k, b]) => [k, { ...EMPTY, value: b.value }]),
        ),
      }),
    },
  ),
);

export function useBox(key: string): Box {
  return useComposerStore((s) => s.boxes[key] ?? EMPTY);
}
