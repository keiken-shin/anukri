import { flushSync } from 'react-dom';
import { useConfirmStore } from '@/stores/confirmStore';

/** The form that is open inside Settings, when there is one. */
export const editor: { open: { changed: boolean; close: () => void } | null } = { open: null };

/** Close that form. When something in it is not saved, asks first. False means: stay. */
export async function leaveEditor(): Promise<boolean> {
  if (
    editor.open?.changed &&
    !(await useConfirmStore.getState().confirm({
      title: 'Leave without saving?',
      message: 'Your changes to this persona are not saved.',
      confirmText: 'Leave',
      cancelText: 'Keep editing',
      kind: 'warning',
    }))
  )
    return false;
  flushSync(() => editor.open?.close());
  return true;
}
