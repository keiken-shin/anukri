import type { Draft } from '@/stores/draftStore';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { formatRelativeTime } from '@/utils';
import { kindOf } from './kinds';

/** One draft in a list, as a chat is on the project page. */
export function DraftRow({ draft, onOpen }: { draft: Draft; onOpen: () => void }) {
  const spec = kindOf(draft.kind);
  const Icon = spec.icon;
  return (
    <Item asChild size="sm" className="hover:bg-accent">
      <button type="button" onClick={onOpen}>
        <ItemMedia variant="icon">
          <Icon />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="w-full truncate font-normal">{draft.title}</ItemTitle>
          <ItemDescription className="w-full truncate text-left text-xs">
            {spec.label} · Version {draft.latest}
          </ItemDescription>
        </ItemContent>
        <span className="shrink-0 text-xs text-muted-foreground">{formatRelativeTime(draft.updated_at)} ago</span>
      </button>
    </Item>
  );
}
