import { ChevronDown, Eye } from '@/components/icons';
import type { ModelInfo } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface ModelSelectorProps {
  models: ModelInfo[];
  selectedModelId: string | null;
  onSelect: (modelId: string) => void;
  loading?: boolean;
  direction?: 'up' | 'down';
}

export function ModelSelector({ models, selectedModelId, onSelect, loading, direction = 'up' }: ModelSelectorProps) {
  const selected = models.find((m) => m.id === selectedModelId);
  const label = loading ? 'Loading' : selected?.displayName || selected?.name || 'Choose a model';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" disabled={loading} className="h-7 min-w-0 shrink gap-1 px-2 font-mono text-xs text-primary">
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={direction === 'up' ? 'top' : 'bottom'} align="start" className="max-h-72 w-60">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Model</DropdownMenuLabel>
        {models.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            No models yet. You can get one in Settings, under Models.
          </p>
        ) : (
          <DropdownMenuRadioGroup value={selectedModelId ?? ''} onValueChange={onSelect}>
            {models.map((m) => (
              <DropdownMenuRadioItem key={m.id} value={m.id} className="items-start">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-mono text-xs font-medium">{m.name}</span>
                    {m.capabilities?.includes('vision') && (
                      <Badge variant="secondary" className="h-4 px-1 text-[10px]" title="Can read images">
                        <Eye />
                        Vision
                      </Badge>
                    )}
                  </div>
                  {m.vendor && <div className="text-[11px] text-muted-foreground">{m.vendor}</div>}
                </div>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
