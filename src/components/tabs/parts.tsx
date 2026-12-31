import type { ComponentProps, ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ChevronRight, FileText, Globe, type Icon } from '@/components/icons';
import { useThings } from '@/services/things';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { progress, spans, type Doc, type Finding } from '@/utils/docs';

/** At most this many documents show in a list that has other things beside it. */
export const DOCS_SHOWN = 4;

const RING = 'outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** One line that opens something. */
export function Row({ icon: Sign, end, children, className, ...props }: { icon?: Icon; end?: ReactNode } & ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn('group/row flex min-h-8.5 w-full cursor-pointer items-center gap-2.75 rounded-lg px-2.5 py-1 text-left text-sm transition-colors hover:bg-accent disabled:cursor-default disabled:hover:bg-transparent', RING, className)}
      {...props}
    >
      {Sign && <Sign className="size-[17px] shrink-0 text-muted-foreground group-hover/row:text-foreground" />}
      <span className="min-w-0 truncate">{children}</span>
      {end !== undefined && <span className="ml-auto flex max-w-[55%] shrink-0 items-center gap-2 truncate pl-2 text-xs text-muted-foreground tabular-nums">{end}</span>}
    </button>
  );
}

/** Something new that nobody has looked at. */
export const Dot = () => <span role="img" aria-label="New" title="New" className="size-[7px] shrink-0 rounded-full bg-primary" />;

/** A tab with nothing in it yet. */
export function TabEmpty({ children }: { children: ReactNode }) {
  return <p className="px-8 py-12 text-center text-sm text-balance text-muted-foreground">{children}</p>;
}

/** The line under the tabs: what this tab can do. */
export function TabBar({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('@container/bar flex h-11 shrink-0 items-center gap-2 border-b pr-2.5 pl-4 text-xs whitespace-nowrap text-muted-foreground', className)} {...props} />;
}

/** Look at a document, at one page if there is one. */
export function openDoc(doc: Pick<Doc, 'name' | 'objectId' | 'type' | 'unit'>, page?: number) {
  if (doc.unit === 'link') void invoke('open_link', { url: doc.name }).catch((e) => toast.error('Could not open the page', { description: String(e) }));
  else if (doc.objectId) useUiStore.getState().openFile({ id: doc.objectId, objectId: doc.objectId, name: doc.name, type: doc.type }, page);
}

/** The page a finding is from, if its document is still here. */
export function openFinding(f: Finding) {
  const doc = useThings.getState().docs.find((d) => d.name === f.doc);
  if (doc) openDoc(doc, f.n);
}

/**
 * The pages of a document from the first to the last: what is read, what is
 * read now, and a mark on each page with a finding. `here`: the page on the
 * screen. `onPick`: a click on the strip goes to the page there.
 */
export function PageStrip({ doc, here, onPick, className }: { doc: Doc; here?: number; onPick?: (page: number) => void; className?: string }) {
  const findings = useThings((s) => s.findings);
  const now = useThings((s) => (s.now?.name === doc.name ? s.now.from : null));
  const at = (page: number) => `${(100 * (page - 0.5)) / doc.total}%`;
  const part = (a: number, b: number) => ({ left: `${(100 * (a - 1)) / doc.total}%`, width: `${(100 * (Math.min(b, doc.total) - a + 1)) / doc.total}%` });
  // One mark for a page, however much was found on it.
  const marks = new Map<number, Finding[]>();
  for (const f of findings) if (f.doc === doc.name && f.n && f.n <= doc.total) marks.set(f.n, [...(marks.get(f.n) ?? []), f]);
  return (
    <span
      className={cn('page-strip', onPick && 'cursor-pointer', className)}
      onClick={
        onPick &&
        ((e) => {
          const box = e.currentTarget.getBoundingClientRect();
          onPick(Math.min(doc.total, Math.floor(((e.clientX - box.left) / box.width) * doc.total) + 1));
        })
      }
    >
      {spans(doc.read).map(([a, b]) => (
        <i key={a} style={part(a, b)} />
      ))}
      {now !== null && <i data-now style={part(now, now + 3)} />}
      {[...marks].map(([page, list]) => (
        <span
          key={page}
          data-mark
          title={`${doc.unit === 'part' ? 'Part' : 'Page'} ${page}: ${list.map((f) => f.said).join('\n')}`}
          style={{ left: at(page) }}
          onClick={(e) => {
            e.stopPropagation();
            onPick ? onPick(page) : openDoc(doc, page);
          }}
        />
      ))}
      {here !== undefined && <b style={{ left: at(here) }} />}
    </span>
  );
}

/** The strip says something only when pages are left, or when something was found. */
const hasStrip = (d: Doc, findings: Finding[], now: string | null) =>
  d.total > 0 && (d.unit === 'page' || d.unit === 'part') && (d.name === now || (d.read.length > 0 && !d.whole) || findings.some((f) => f.doc === d.name && f.n));

/** One document, with its pages. */
export function DocRow({ doc }: { doc: Doc }) {
  const strip = useThings((s) => hasStrip(doc, s.findings, s.now?.name ?? null));
  const Sign = doc.unit === 'link' ? Globe : FileText;
  return (
    <button
      type="button"
      data-slot="doc"
      disabled={!doc.objectId && doc.unit !== 'link'}
      onClick={() => openDoc(doc)}
      title={doc.name}
      className={cn('group/row block w-full cursor-pointer rounded-lg px-2.5 pt-1.75 pb-2.25 text-left text-sm transition-colors hover:bg-accent disabled:cursor-default disabled:hover:bg-transparent', RING)}
    >
      <span className="flex items-center gap-2.75">
        <Sign className="size-[17px] shrink-0 text-muted-foreground group-hover/row:text-foreground" />
        <span className="min-w-0 truncate">{doc.name}</span>
        <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{progress(doc)}</span>
      </span>
      {strip && <PageStrip doc={doc} className="mt-2 mb-px ml-7" />}
    </button>
  );
}

/** The first documents, and the way to all of them. */
export function FirstDocs({ docs }: { docs: Doc[] }) {
  return (
    <>
      {docs.slice(0, DOCS_SHOWN).map((d) => (
        <DocRow key={d.objectId ?? d.name} doc={d} />
      ))}
      {docs.length > DOCS_SHOWN && (
        <button
          type="button"
          onClick={() => useUiStore.getState().openTab('docs')}
          className={cn('flex min-h-8.5 w-full cursor-pointer items-center gap-1 rounded-lg pr-2.5 pl-9.75 text-left text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground', RING)}
        >
          Show all {docs.length}
          <ChevronRight className="size-3.5" />
        </button>
      )}
    </>
  );
}
