import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSavedText } from '@/hooks/useSavedText';
import { useProjectStore } from '@/stores/projectStore';
import { usePersonaStore } from '@/stores/personaStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { PersonaAvatar } from '@/components/personas/PersonaAvatar';
import type { Project } from '@/types';
import { SaveState } from '@/components/memory/SaveState';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { deleteWorkspace } from './deleteWorkspace';
import { MemoryScope } from './MemoryScope';

// Radix Select has no empty value, so "use the default" gets a name.
const DEFAULT = '__default__';

/** Everything about a workspace that is set once and then left alone. */
export function SettingsDialog({ workspace, onClose }: { workspace: Project; onClose: () => void }) {
  const navigate = useNavigate();
  const { updateProject } = useProjectStore();
  const { personas, fetchPersonas } = usePersonaStore();
  const defaultId = useSettingsStore((s) => s.settings.default_persona_id);
  const defaultPersona = personas.find((p) => p.id === defaultId);

  useEffect(() => {
    if (personas.length === 0) fetchPersonas();
  }, [personas.length, fetchPersonas]);

  const name = useSavedText(`name:${workspace.id}`, workspace.name, async (text) => {
    if (!text.trim()) throw new Error('a workspace needs a name.');
    await updateProject(workspace.id, { name: text.trim() });
  });
  const about = useSavedText(`about:${workspace.id}`, workspace.description || '', (text) =>
    updateProject(workspace.id, { description: text.trim() }),
  );
  const instructions = useSavedText(`instructions:${workspace.id}`, workspace.instructions || '', (text) =>
    updateProject(workspace.id, { instructions: text }),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle>Workspace settings</DialogTitle>
          <DialogDescription className="sr-only">Changes are saved as you make them.</DialogDescription>
        </DialogHeader>
        <FieldGroup className="min-h-0 gap-6 overflow-y-auto px-6 py-5">
          <Field>
            <FieldLabel htmlFor="set-name">Name</FieldLabel>
            <Input id="set-name" value={name.value} onChange={(e) => name.change(e.target.value)} />
            {(name.error || name.state !== 'idle') && <SaveState state={name.state} error={name.error} />}
          </Field>
          <Field>
            <FieldLabel htmlFor="set-about">What it is about</FieldLabel>
            <Input id="set-about" value={about.value} onChange={(e) => about.change(e.target.value)} />
            {(about.error || about.state !== 'idle') && <SaveState state={about.state} error={about.error} />}
          </Field>
          <Field>
            <FieldLabel htmlFor="set-instructions">Instructions</FieldLabel>
            <FieldDescription>The goal, the voice and the limits. Every chat here follows them.</FieldDescription>
            <Textarea
              id="set-instructions"
              value={instructions.value}
              onChange={(e) => instructions.change(e.target.value)}
              placeholder="Answer from the HP-400 manuals. Cite the page for every value."
              rows={5}
              className="resize-y"
            />
            {(instructions.error || instructions.state !== 'idle') && <SaveState state={instructions.state} error={instructions.error} />}
          </Field>
          <Field orientation="horizontal" className="items-center justify-between gap-8">
            <FieldContent>
              <FieldLabel htmlFor="set-persona">Persona</FieldLabel>
              <FieldDescription>Who answers here.</FieldDescription>
            </FieldContent>
            <Select
              value={workspace.persona_id || DEFAULT}
              onValueChange={(v) => updateProject(workspace.id, { persona_id: v === DEFAULT ? '' : v })}
            >
              <SelectTrigger id="set-persona" className="w-56 shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value={DEFAULT}>Default ({defaultPersona?.name || 'Assistant'})</SelectItem>
                <SelectSeparator />
                {personas.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <PersonaAvatar name={p.name} avatar={p.avatar} size="sm" />
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Should it share what it learns?</FieldLabel>
            <MemoryScope isolated={!!workspace.isolated} onChange={(isolated) => updateProject(workspace.id, { isolated })} />
            <FieldDescription className="text-xs">
              {workspace.isolated
                ? 'If you share it, your other chats can use the ideas in its graph. Its own "About you" note is put aside.'
                : 'If you isolate it, it starts with an empty "About you" note. What your other chats already learned from it stays with them.'}
            </FieldDescription>
          </Field>
        </FieldGroup>
        <div className="flex justify-between border-t px-6 py-3">
          <Button variant="ghost" onClick={() => deleteWorkspace(workspace, () => navigate('/workspaces'))} className="-ml-3 text-destructive hover:bg-destructive/10 hover:text-destructive">
            Delete workspace
          </Button>
          <Button onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
