import { useEffect, useMemo, useRef } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Quote, X } from '@/components/icons';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { isRecording } from '@/services/documents';
import type { Proof } from '@/stores/tabs';
import { useUiStore } from '@/stores/uiStore';
import { chipFor, claimAt, placeOf, type Source } from './Citations';
import { Listen } from './Listen';
import { pageAt, provingPart, saidAt } from './proof';

/**
 * T7.4 `ProofPair`, which answers need 1 of the design brief: the reader
 * could not see a claim and the passage behind it at the same time.
 *
 * So the claim stays on the screen, and its document opens beside it, at the
 * words that prove it. J and K step to the next claim and the one before.
 * The passage behind a mark in a draft stands under that draft (T11.18).
 */

/** The passage of a proof, and the part of it that shares most with the claim. */
export function useProof(proof: Proof | undefined): { source: Source; part: [number, number] | null; page: number } | null {
  return useMemo(() => {
    const source = proof?.sources.find((s) => s.n === proof.n);
    if (!proof || !source) return null;
    const part = provingPart(source.text, proof.claim ?? '');
    return { source, part, page: source.page || pageAt(source.text, part) };
  }, [proof?.n, proof?.claim, proof?.sources]);
}

/** J and K, the keys the brief asks for, plus the arrows for anyone who does not know them. */
export function useProofKeys(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const { stepProof, closeProof } = useUiStore.getState();
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // While the reader types, the next question would lose its letters.
      if (el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName) || el.closest('[role=menu], [role=tab]'))) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'ArrowDown') stepProof(1);
      else if (e.key === 'k' || e.key === 'ArrowUp') stepProof(-1);
      else if (e.key === 'Escape') closeProof();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
}

/**
 * For what draws the marks. After a step it brings the mark itself back on
 * screen: a new passage beside a claim that is off the top of a long answer is
 * the very thing this exists to prevent.
 */
export function useClaimOnPage(proof: Proof | null | undefined) {
  useEffect(() => {
    if (!proof || proof.claim !== undefined) return;
    const chip = chipFor(proof.messageId, proof.n);
    if (!chip) return;
    chip.scrollIntoView({ block: 'center', behavior: 'smooth' });
    useUiStore.getState().setClaim(claimAt(chip));
  }, [proof?.messageId, proof?.n, proof?.claim]);
}

/** "3 of 12", and the way to the claims before and after. */
export function ProofSteps({ proof }: { proof: Proof }) {
  const { stepProof } = useUiStore.getState();
  const i = proof.sources.findIndex((s) => s.n === proof.n);
  if (proof.sources.length < 2) return null;
  return (
    <span className="flex shrink-0 items-center">
      <Button variant="ghost" size="icon-xs" className="[&_svg]:size-4!" disabled={i === 0} onClick={() => stepProof(-1)} title="The claim before this one (K)" aria-label="The claim before this one">
        <ChevronUp />
      </Button>
      <span className="px-0.5 text-[11px] tabular-nums" title="Claims in this answer">
        {i + 1}/{proof.sources.length}
      </span>
      <Button variant="ghost" size="icon-xs" className="[&_svg]:size-4!" disabled={i === proof.sources.length - 1} onClick={() => stepProof(1)} title="The next claim (J)" aria-label="The next claim">
        <ChevronDown />
      </Button>
    </span>
  );
}

/** The passage alone, as the model was given it. */
export function Passage({ proof }: { proof: Proof }) {
  const found = useProof(proof);
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    // Braces: newer engines return a promise here, and an effect may not.
    mark.current?.scrollIntoView({ block: 'center' });
  }, [found]);
  if (!found) return null;
  const { source, part } = found;
  return (
    <>
      {isRecording(source.file) && (
        <Listen key={source.object_id} objectId={source.object_id} from={saidAt(source.text, part) ?? Math.max(0, source.page - 1) * 60} />
      )}
      <div data-scroll className="min-h-0 flex-1 overflow-y-auto p-3">
        {/* Paper, not the sheet: a passage lifted out of a document must read
            as a quotation, in both light and dark. */}
        <p className="mx-auto max-w-[46rem] rounded-md border border-black/5 bg-paper p-4 font-document text-sm leading-relaxed whitespace-pre-wrap text-paper-foreground">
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
    </>
  );
}

export const openInOwnProgram = (objectId: string, page = 1) =>
  invoke('open_source', { objectId, page }).catch((e) => toast.error('Could not open the file', { description: String(e) }));

/** The passage behind a mark in a draft, under that draft, so that its claim stays on screen too. */
export function PassageUnder({ proof }: { proof: Proof }) {
  const found = useProof(proof);
  useProofKeys(true);
  if (!found) return null;
  return (
    <section aria-label="Source" className="flex h-[45%] shrink-0 flex-col border-t">
      <div className="flex shrink-0 items-center gap-1 border-b py-1.5 pr-1.5 pl-3 text-xs text-muted-foreground">
        <Quote className="size-3.5 shrink-0" />
        <span className="mr-auto min-w-0 truncate pl-1" title={placeOf(found.source)}>
          {placeOf(found.source)}
        </span>
        <ProofSteps proof={proof} />
        <Button variant="ghost" size="icon-sm" className="size-7" onClick={() => void openInOwnProgram(found.source.object_id, found.page)} title="Open the file" aria-label="Open the file">
          <ExternalLink />
        </Button>
        <Button variant="ghost" size="icon-sm" className="size-7" onClick={() => useUiStore.getState().closeProof()} title="Close (Esc)" aria-label="Close">
          <X />
        </Button>
      </div>
      <Passage proof={proof} />
    </section>
  );
}
