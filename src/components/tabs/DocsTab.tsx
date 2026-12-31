import { useState } from 'react';
import { Search } from '@/components/icons';
import { useThings } from '@/services/things';
import type { Doc } from '@/utils/docs';
import { DocRow, TabBar, TabEmpty } from './parts';

/** Every document of the chat, however many there are. */
export function DocsTab() {
  const docs = useThings((s) => s.docs);
  const now = useThings((s) => s.now?.name);
  const [find, setFind] = useState('');
  if (docs.length === 0) return <TabEmpty>No documents yet. The files that you add, and what Anukri reads, come here.</TabEmpty>;

  const wanted = docs.filter((d) => d.name.toLowerCase().includes(find.trim().toLowerCase()));
  const parts: [string, Doc[]][] = [
    ['Reading now', wanted.filter((d) => d.name === now)],
    ['Not read in full', wanted.filter((d) => d.name !== now && !d.whole)],
    ['Read in full', wanted.filter((d) => d.name !== now && d.whole)],
  ];
  return (
    <>
      <TabBar className="pl-2.5">
        <label className="flex h-7.5 min-w-0 flex-1 cursor-text items-center gap-2 rounded-full bg-muted px-3 focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset @md/bar:max-w-75">
          <Search className="size-[15px] shrink-0" />
          <input
            value={find}
            onChange={(e) => setFind(e.target.value)}
            placeholder="Find a document"
            aria-label="Find a document"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
        <span className="ml-auto pr-1.5 tabular-nums">
          {docs.filter((d) => d.whole).length} of {docs.length} read
        </span>
      </TabBar>
      <div data-scroll className="min-h-0 flex-1 overflow-y-auto px-2 pb-5">
        {parts.map(
          ([title, list]) =>
            list.length > 0 && (
              <section key={title}>
                <h3 className="sticky top-0 z-1 flex justify-between bg-card px-2.5 pt-4 pb-2 text-[13px] font-medium text-muted-foreground">
                  {title}
                  <span className="text-xs font-normal tabular-nums">{list.length}</span>
                </h3>
                {list.map((d) => (
                  <DocRow key={d.objectId ?? d.name} doc={d} />
                ))}
              </section>
            ),
        )}
        {wanted.length === 0 && <p className="px-2.5 pt-5 text-[13px] text-muted-foreground">No document has that name.</p>}
      </div>
    </>
  );
}
