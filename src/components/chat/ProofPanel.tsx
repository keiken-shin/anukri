import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { ChevronDown, ChevronUp, ExternalLink, Quote, X } from '@/components/icons';
import { SidePanel } from '@/components/layout/SidePanel';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useUiStore } from '@/stores/uiStore';
import { isRecording } from '@/services/documents';
import { chipFor, claimAt, placeOf } from './Citations';
import { Listen } from './Listen';
import { pageAt, provingPart, saidAt } from './proof';

/**
 * T7.4 `ProofPair`, which answers need 1 of the design brief: the reader
 * could not see a claim and the passage behind it at the same time.
 *
 * The passage used to open in a popover over the answer, so reading the proof
 * hid the claim it was proving. This is a sheet beside the page instead:
 * the claim stays on screen, marked in highlighter, while its passage sits
 * here on paper. J and K step to the next claim and the one before.
 *
 * The passage behind a mark in a draft stands under that draft, `inDraft`, so
 * that its claim stays on screen too (T11.18).
 */
export function ProofPanel({ inDraft = false }: { inDraft?: boolean }) {
  const proof = useUiStore((s) => (!!s.proof?.inDraft === inDraft ? s.proof : null));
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
    const chip = chipFor(proof.messageId, proof.n);
    // A clicked mark is already in view, and may be the second one for its
    // source: only a step goes looking for it.
    if (proof.claim === undefined) chip?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setClaim(proof.claim ?? (chip ? claimAt(chip) : ''));
  }, [proof]);

  // The sentence that proves the claim, marked and brought into view, so the
  // reader does not have to look for it in a page of text (T9.39).
  const [claim, setClaim] = useState('');
  const mark = useRef<HTMLElement>(null);
  const part = source ? provingPart(source.text, claim) : null;
  useEffect(() => {
    // Braces: newer engines return a promise here, and an effect may not.
    mark.current?.scrollIntoView({ block: 'center' });
  }, [source, part?.[0]]);

  const openSource = async () => {
    try {
      await invoke('open_source', { objectId: source!.object_id, page: source!.page || pageAt(source!.text, part) });
    } catch (e) {
      toast.error('Could not open the file', { description: String(e) });
    }
  };

  if (!proof || !source) return null;

  const content = (
    <>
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

      <div className="flex shrink-0 items-start justify-between gap-2 border-b py-1.5 pr-1.5 pl-3">
        <p className="min-w-0 py-1 text-xs leading-snug break-words text-muted-foreground">{placeOf(source)}</p>
        <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={openSource} title="Open the file" aria-label="Open the file">
          <ExternalLink />
        </Button>
      </div>

      {isRecording(source.file) && (
        <Listen key={source.object_id} objectId={source.object_id} from={saidAt(source.text, part) ?? Math.max(0, source.page - 1) * 60} />
      )}

      <ScrollArea className="min-h-0 flex-1">
        {/* Paper, not the sheet: a passage lifted out of a document must read
            as a quotation, in both light and dark. */}
        <div className="p-3">
          <p className="rounded-md border border-black/5 bg-paper p-3 font-document text-sm leading-relaxed whitespace-pre-wrap text-paper-foreground">
            {part ? (
              <>
                {source.text.slice(0, part[0])}
                <mark ref={mark} className="rounded-xs bg-marker text-marker-foreground">
                  {source.text.slice(...part)}
                </mark>
                {source.text.slice(part[1])}
              </>
            ) : (
              source.text
            )}
          </p>
        </div>
      </ScrollArea>

      <p className="shrink-0 border-t px-3 py-2 text-[11px] text-muted-foreground">
        {part ? 'The marked words are the closest match. ' : ''}J and K step between claims. Esc closes.
      </p>
    </>
  );
  return inDraft ? (
    <section aria-label="Source" className="flex h-[45%] shrink-0 flex-col border-t">
      {content}
    </section>
  ) : (
    // A sheet of its own on the desk, like the graph panel, so the answer and
    // its proof read as two pieces of work side by side.
    <SidePanel name="source" label="Source" min={280} first="22rem">
      {content}
    </SidePanel>
  );
}
