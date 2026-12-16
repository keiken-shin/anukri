import { useEffect } from 'react';
import { useProjectStore } from '@/stores/projectStore';
import { usePersonaStore } from '@/stores/personaStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { MemoryBlocks } from '@/components/memory/MemoryBlocks';
import { PersonaAvatar } from '@/components/personas/PersonaAvatar';
import type { Project } from '@/types';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';

// Radix Select has no empty value, so "use the default" gets a name.
const DEFAULT = '__default__';

export function ProjectSettingsTab({ project }: { project: Project }) {
  const { updateProject } = useProjectStore();
  const { personas, fetchPersonas } = usePersonaStore();
  const { settings } = useSettingsStore();

  useEffect(() => {
    if (personas.length === 0) fetchPersonas();
  }, [personas.length, fetchPersonas]);

  const defaultPersona = personas.find((p) => p.id === settings.default_persona_id);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-10 px-10 py-8">
      <FieldSet>
        <FieldLegend variant="label">Behavior</FieldLegend>
        <Field orientation="horizontal" className="items-center justify-between gap-8">
          <FieldContent>
            <FieldLabel htmlFor="project-persona">Persona</FieldLabel>
            <FieldDescription>How the model behaves in this project's chats. It replaces the default persona.</FieldDescription>
          </FieldContent>
          <Select
            value={project.persona_id || DEFAULT}
            onValueChange={(v) => updateProject(project.id, { persona_id: v === DEFAULT ? '' : v })}
          >
            <SelectTrigger id="project-persona" className="w-56 shrink-0">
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
      </FieldSet>

      <FieldSeparator />

      <FieldSet>
        <FieldLegend variant="label">Memory</FieldLegend>
        <MemoryBlocks sessionId={null} projectId={project.id} />
      </FieldSet>
    </div>
  );
}
