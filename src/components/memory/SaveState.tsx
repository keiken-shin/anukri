import { Check } from '@/components/icons';
import { FieldError } from '@/components/ui/field';

/** The line under a field that saves itself (`useSavedText`). */
export function SaveState({ state, error }: { state: 'idle' | 'saving' | 'saved'; error: string | null }) {
  if (error) return <FieldError>Not saved: {error}</FieldError>;
  return (
    <span className="flex h-5 items-center gap-1 text-xs text-muted-foreground" role="status">
      {state === 'saving' && 'Saving...'}
      {state === 'saved' && (
        <>
          <Check className="size-3 text-success" /> Saved
        </>
      )}
    </span>
  );
}
