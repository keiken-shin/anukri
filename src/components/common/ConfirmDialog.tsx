import { useRef } from 'react';
import { TriangleAlert, Info } from '@/components/icons';
import { useConfirmStore } from '@/stores/confirmStore';
import { cn } from '@/utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export function ConfirmDialog() {
  const { isOpen, options, respond } = useConfirmStore();
  const actionRef = useRef<HTMLButtonElement>(null);
  // Keep the last text on screen while the dialog animates out.
  const last = useRef(options);
  if (options) last.current = options;
  const opts = options ?? last.current;

  if (!opts) return null;
  const isDanger = opts.kind === 'danger' || opts.kind === 'warning';

  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => !open && respond(false)}>
      <AlertDialogContent
        className="sm:max-w-md"
        // Focus the confirm button, so Enter confirms, as it always has.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          actionRef.current?.focus();
        }}
      >
        <AlertDialogHeader className="flex-row items-start gap-3 text-left">
          <div
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-full',
              isDanger ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
            )}
          >
            {isDanger ? <TriangleAlert className="size-4" /> : <Info className="size-4" />}
          </div>
          <div className="space-y-1.5 pt-1.5">
            <AlertDialogTitle>{opts.title}</AlertDialogTitle>
            <AlertDialogDescription>{opts.message}</AlertDialogDescription>
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => respond(false)}>
            {opts.cancelText || 'Cancel'}
          </AlertDialogCancel>
          <AlertDialogAction
            ref={actionRef}
            variant={isDanger ? 'destructive' : 'default'}
            onClick={() => respond(true)}
          >
            {opts.confirmText || (isDanger ? 'Delete' : 'Confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
