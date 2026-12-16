import { PageHeader } from '@/components/common/PageHeader';
import { MemoryBlocks } from '@/components/memory/MemoryBlocks';

/**
 * The memory that goes into chats outside a project.
 *
 * `user_facts` shown here is the same block every chat sees, in a project or
 * not. A project's own `persona` and `task_state` are edited in that project's
 * settings. The old free-form list of notes was removed on 2026-12-10: it was
 * never sent to the model, so it only looked like memory.
 */
export function MemoriesPage() {
  return (
    <div className="px-12 py-12 max-w-4xl">
      <PageHeader
        label="WHAT I REMEMBER"
        title="Memory"
        description="Short notes that go into every chat, so the assistant does not have to be told twice. The model keeps them up to date, and you can correct them here."
      />
      {/* No session and no project means the global scope. */}
      <MemoryBlocks />
    </div>
  );
}
