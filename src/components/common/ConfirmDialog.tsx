import { useRef } from 'react';
import { useConfirmStore } from '@/stores/confirmStore';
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
  const cancelRef = useRef<HTMLButtonElement>(null);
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
          (opts.careful ? cancelRef : actionRef).current?.focus();
        }}
      >
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>{opts.title}</AlertDialogTitle>
          <AlertDialogDescription>{opts.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef} onClick={() => respond(false)}>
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
