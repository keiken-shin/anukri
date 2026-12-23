import { useEffect, useState } from 'react';
import { ArrowLeft, Pencil, Plus, Trash2 } from '@/components/icons';
import { PERSONA_AVATARS, PersonaAvatar, personaAvatarSrc } from '@/components/personas/PersonaAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useConfirmStore } from '@/stores/confirmStore';
import { usePersonaStore } from '@/stores/personaStore';
import { useSettingsStore } from '@/stores/settingsStore';
import type { Persona } from '@/types';
import { editor, leaveEditor } from './editor';
import { Setting, Settings } from './Setting';

function PersonaEditor({ persona, onDone }: { persona: Persona | null; onDone: () => void }) {
  const { createPersona, updatePersona } = usePersonaStore();
  const [name, setName] = useState(persona?.name ?? '');
  const [description, setDescription] = useState(persona?.description ?? '');
  const [prompt, setPrompt] = useState(persona?.prompt ?? '');
  const [firstAvatar] = useState(
    persona?.avatar ?? PERSONA_AVATARS[Math.floor(Math.random() * PERSONA_AVATARS.length)]
  );
  const [avatar, setAvatar] = useState(firstAvatar);
  const valid = name.trim() && prompt.trim();
  const changed =
    name !== (persona?.name ?? '') || description !== (persona?.description ?? '') || prompt !== (persona?.prompt ?? '') || avatar !== firstAvatar;

  // So that Settings asks before it leaves with something not saved.
  useEffect(() => {
    editor.open = { changed, close: onDone };
    return () => {
      editor.open = null;
    };
  }, [changed, onDone]);

  const save = async () => {
    if (!valid) return;
    const data = { name: name.trim(), description: description.trim() || undefined, prompt: prompt.trim(), avatar };
    if (persona) {
      await updatePersona(persona.id, data);
    } else {
      const created = await createPersona(data.name, data.prompt, data.description);
      if (created.avatar !== avatar) await updatePersona(created.id, { avatar });
    }
    onDone();
  };

  return (
    <div className="flex flex-col">
      <div className="mb-6 flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" onClick={() => void leaveEditor()} aria-label="Back to personas">
          <ArrowLeft />
        </Button>
        <h2 className="text-lg font-semibold text-foreground">{persona ? 'Edit persona' : 'New persona'}</h2>
      </div>

      <FieldGroup>
        <Field>
          <FieldLabel>Picture</FieldLabel>
          <ToggleGroup
            type="single"
            value={avatar}
            onValueChange={(v) => v && setAvatar(v)}
            spacing={2}
            className="flex-wrap"
            aria-label="Picture"
          >
            {PERSONA_AVATARS.map((a) => (
              <ToggleGroupItem
                key={a}
                value={a}
                aria-label={`Picture ${a.slice(1)}`}
                className="size-11 rounded-full p-0.5 data-[state=on]:bg-transparent data-[state=on]:ring-2 data-[state=on]:ring-primary"
              >
                <img src={personaAvatarSrc(a)} alt="" className="size-full rounded-full object-cover" />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <Field>
          <FieldLabel htmlFor="persona-name">Name</FieldLabel>
          <Input
            id="persona-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Technical writer"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="persona-desc">Description</FieldLabel>
          <Input
            id="persona-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Writes clear procedures from manuals"
          />
          <FieldDescription>Optional. Shown when you choose a persona.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="persona-prompt">Instructions</FieldLabel>
          <Textarea
            id="persona-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="You write short, numbered steps. You cite the manual page for every step."
            className="h-48 resize-none font-mono"
          />
          <FieldDescription>How Anukri behaves in chats that use this persona.</FieldDescription>
        </Field>
      </FieldGroup>

      <div className="mt-6 flex justify-end gap-2 border-t pt-4">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={save} disabled={!valid}>
          Save
        </Button>
      </div>
    </div>
  );
}

export function PersonasPanel() {
  const { settings, updateSetting } = useSettingsStore();
  const { personas, deletePersona } = usePersonaStore();
  const [editing, setEditing] = useState<Persona | null | undefined>(undefined);

  if (editing !== undefined) {
    return <PersonaEditor persona={editing} onDone={() => setEditing(undefined)} />;
  }

  const remove = async (p: Persona) => {
    const yes = await useConfirmStore.getState().confirm({
      title: `Delete ${p.name}?`,
      message: 'Chats that used this persona keep their messages.',
      kind: 'warning',
    });
    if (!yes) return;
    await deletePersona(p.id);
    if (settings.default_persona_id === p.id) updateSetting('default_persona_id', 'default-assistant');
  };

  return (
    <Settings>
      <Setting id="persona" control="setting-default-persona">
          <Select value={settings.default_persona_id || ''} onValueChange={(v) => updateSetting('default_persona_id', v)}>
            <SelectTrigger id="setting-default-persona" className="w-56">
              <SelectValue placeholder="Choose a persona" />
            </SelectTrigger>
            <SelectContent>
              {personas.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <PersonaAvatar name={p.name} avatar={p.avatar} size="sm" />
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
      </Setting>
      <Setting
        id="personas"
        below
        extra={
          <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
            <Plus />
            New persona
          </Button>
        }
      >
        <ItemGroup className="gap-2">
          {personas.map((p) => (
            <Item key={p.id} variant="outline">
              <ItemMedia>
                <PersonaAvatar name={p.name} avatar={p.avatar} size="lg" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  {p.name}
                  {settings.default_persona_id === p.id && <Badge variant="secondary">Default</Badge>}
                </ItemTitle>
                {p.description && <ItemDescription>{p.description}</ItemDescription>}
              </ItemContent>
              <ItemActions>
                <Button variant="ghost" size="icon-sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                  <Pencil />
                </Button>
                {p.id !== 'default-assistant' && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => remove(p)}
                    aria-label={`Delete ${p.name}`}
                    className="hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 />
                  </Button>
                )}
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      </Setting>
    </Settings>
  );
}
