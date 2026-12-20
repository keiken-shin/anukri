import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, ChevronUp, Quote, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useUiStore } from '@/stores/uiStore';
import { placeOf } from './Citations';

/**
 * T7.4 `ProofPair`, which answers need 1 of the design brief: the reader
 * could not see a claim and the passage behind it at the same time.
 *
 * The passage used to open in a popover over the answer, so reading the proof
 * hid the claim it was proving. This is a sheet beside the page instead:
 * the claim stays on screen, marked in highlighter, while its passage sits
 * here on paper. J and K step to the next claim and the one before.
 */
export function ProofPanel() {
  const proof = useUiStore((s) => s.proof);
  const closeProof = useUiStore((s) => s.closeProof);
  const stepProof = useUiStore((s) => s.stepProof);
  const { pathname } = useLocation();

  // A passage belongs to one answer in one chat. Leaving that chat must take
  // it away, or the panel quietly shows proof for something no longer on screen.
  useEffect(() => closeProof(), [pathname, closeProof]);

  const i = proof ? proof.sources.findIndex((s) => s.n === proof.n) : -1;
  const source = i >= 0 ? proof!.sources[i] : null;

  // J and K, the keys the brief asks for, plus the arrows for anyone who does
  // not know them. Ignored while the reader is typing, or the next question
  // would lose its letters to the panel.
  useEffect(() => {
    if (!proof) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'ArrowDown') stepProof(1);
      else if (e.key === 'k' || e.key === 'ArrowUp') stepProof(-1);
      else if (e.key === 'Escape') closeProof();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [proof, stepProof, closeProof]);

  // Bring the claim itself back on screen. Without this, stepping with J
  // changes the passage while the claim it belongs to stays off the top of a
  // long answer, which is the very thing this panel exists to prevent.
  useEffect(() => {
    if (!proof) return;
    document
      .querySelector(`[data-cite="${CSS.escape(`${proof.messageId}-${proof.n}`)}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [proof]);

  if (!proof || !source) return null;

  return (
    // A sheet of its own on the desk, like the graph panel, so the answer and
    // its proof read as two pieces of work side by side.
    <div className="flex w-[22rem] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
          <Quote className="size-3.5 shrink-0" />
          <span className="truncate">Source {source.n}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={i === 0}
            onClick={() => stepProof(-1)}
            title="The claim before this one (K)"
            aria-label="The claim before this one"
          >
            <ChevronUp />
          </Button>
          <span className="px-1 text-[11px] tabular-nums text-muted-foreground">
            {i + 1}/{proof.sources.length}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={i === proof.sources.length - 1}
            onClick={() => stepProof(1)}
            title="The next claim (J)"
            aria-label="The next claim"
          >
            <ChevronDown />
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={closeProof} title="Close" aria-label="Close">
            <X />
          </Button>
        </div>
      </div>

      <p className="shrink-0 border-b px-3 py-2 text-xs leading-snug break-words text-muted-foreground">{placeOf(source)}</p>

      <ScrollArea className="min-h-0 flex-1">
        {/* Paper, not the sheet: a passage lifted out of a document must read
            as a quotation, in both light and dark. */}
        <div className="p-3">
          <p className="rounded-md border border-black/5 bg-paper p-3 font-document text-sm leading-relaxed whitespace-pre-wrap text-paper-foreground">
            {source.text}
          </p>
        </div>
      </ScrollArea>

      <p className="shrink-0 border-t px-3 py-2 text-[11px] text-muted-foreground">
        J and K step between claims. Esc closes.
      </p>
    </div>
  );
}
