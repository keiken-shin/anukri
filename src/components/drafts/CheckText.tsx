import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ListChecks } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useDraftStore, type Draft } from '@/stores/draftStore';
import { useProjectStore } from '@/stores/projectStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * T11.14. A text from anywhere, also from another app, held against the files
 * of a workspace. It opens as a draft: each sentence with the page to compare
 * it with, and a warning where a number or a quotation is not there.
 */
export function CheckTextButton({ workspaceId, variant = 'outline' }: { workspaceId?: string; variant?: 'outline' | 'ghost' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} className={variant === 'ghost' ? 'text-muted-foreground' : undefined} onClick={() => setOpen(true)}>
        <ListChecks />
        Check a text
      </Button>
      {open && <CheckTextDialog workspaceId={workspaceId} onClose={() => setOpen(false)} />}
    </>
  );
}

function CheckTextDialog({ workspaceId, onClose }: { workspaceId?: string; onClose: () => void }) {
  const projects = useProjectStore((s) => s.projects).filter((p) => !p.archived || p.id === workspaceId);
  const [workspace, setWorkspace] = useState(workspaceId ?? projects[0]?.id ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const check = async () => {
    setBusy(true);
    setError('');
    try {
      const draft = await invoke<Draft>('check_text', { text, projectId: workspace });
      useDraftStore.getState().bump(draft.id);
      onClose();
      useUiStore.getState().openDraft({ id: draft.id });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Check a text</DialogTitle>
          <DialogDescription>
            Paste a text from anywhere. Anukri looks for each sentence in your files, shows you the closest page, and warns you when a number or a
            quotation is not on it. It compares, and does not judge: what the words mean is for you to read.
          </DialogDescription>
        </DialogHeader>
        {projects.length === 0 ? (
          <p className="text-sm">Your files live in a workspace. Make one, add your files to it, and then come back.</p>
        ) : (
          <FieldGroup className="gap-5">
            <Field>
              <FieldLabel htmlFor="check-text">Text</FieldLabel>
              <Textarea
                id="check-text"
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={busy}
                placeholder="A letter, a report, or an answer from another app"
                className="max-h-[40vh] min-h-40"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="check-workspace">Files of</FieldLabel>
              <Select value={workspace} onValueChange={setWorkspace} disabled={busy}>
                <SelectTrigger id="check-workspace" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </FieldGroup>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {projects.length === 0 ? 'Close' : 'Cancel'}
          </Button>
          {projects.length > 0 && (
            <Button onClick={check} disabled={busy || !text.trim() || !workspace}>
              {busy ? 'Checking...' : 'Check'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
