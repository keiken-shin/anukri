import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import type { DraftWrite } from './writes';
import { frontDraft, useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { kindName, kindOf } from './kinds';

/** A draft version in the chat. Clicking it opens that version beside the chat. */
export function DraftCard({ write }: { write: DraftWrite }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gone, setGone] = useState(false);
  const revision = useDraftStore((s) => s.revision[write.draftId] ?? 0);
  const openDraft = useUiStore((s) => s.openDraft);
  const isOpen = useUiStore((s) => {
    const d = frontDraft(s);
    return d?.id === write.draftId && (d.n ?? null) === write.version;
  });

  useEffect(() => {
    let live = true;
    invoke<Draft>('get_draft', { id: write.draftId })
      .then((d) => live && setDraft(d))
      .catch(() => live && setGone(true));
    return () => {
      live = false;
    };
  }, [write.draftId, revision]);

  if (gone) {
    return <p className="my-3 text-xs text-muted-foreground">A draft was written here. It has since been deleted.</p>;
  }
  if (!draft) return null;
  const spec = kindOf(draft.kind);
  const Icon = spec.icon;

  return (
    <Item asChild variant="outline" className={cn('my-3 cursor-pointer bg-card text-left shadow-xs hover:bg-accent', isOpen && 'border-primary ring-1 ring-primary/20')}>
      <button type="button" onClick={() => openDraft({ id: draft.id, n: write.version })}>
        <ItemMedia variant="icon">
          <Icon />
        </ItemMedia>
        <ItemContent className="min-w-0 items-start">
          <ItemTitle className="max-w-full truncate">{draft.title}</ItemTitle>
          <ItemDescription className="max-w-full truncate text-left">
            {kindName(draft)} · Version {write.version}
            {write.change && ` · ${write.change}`}
          </ItemDescription>
        </ItemContent>
      </button>
    </Item>
  );
}
