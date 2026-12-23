import { useConfirmStore } from '@/stores/confirmStore';
import { useProjectStore } from '@/stores/projectStore';
import type { Project } from '@/types';

/** Ask, then delete. `before` runs in between, to leave the page that is about to go. */
export async function deleteWorkspace(w: Project, before?: () => void) {
  const yes = await useConfirmStore.getState().confirm({
    title: `Delete ${w.name}?`,
    message:
      'Its files, notes and settings are deleted. Its chats are kept, outside any workspace.' +
      (w.isolated ? ' They are not isolated any more. Its own memory and graph are deleted.' : ''),
    confirmText: 'Delete',
    kind: 'danger',
  });
  if (!yes) return;
  before?.();
  await useProjectStore.getState().deleteProject(w.id);
}
