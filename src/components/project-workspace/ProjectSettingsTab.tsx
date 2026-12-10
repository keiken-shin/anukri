import React, { useEffect } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { FolderOpen, X } from 'lucide-react';
import { useProjectStore } from '@/stores/projectStore';
import { usePersonaStore } from '@/stores/personaStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useToolStore } from '@/stores/toolStore';
import { MemoryBlocks } from '@/components/memory/MemoryBlocks';
import type { Project } from '@/types';

interface ProjectSettingsTabProps {
  project: Project;
}

export function ProjectSettingsTab({ project }: ProjectSettingsTabProps) {
  const { updateProject } = useProjectStore();
  const { personas, fetchPersonas } = usePersonaStore();
  const { settings } = useSettingsStore();

  useEffect(() => {
    if (personas.length === 0) {
      fetchPersonas();
    }
  }, [personas.length, fetchPersonas]);

  const defaultPersona = personas.find(p => p.id === settings.default_persona_id);

  /**
   * Pick the folder the model may read.
   *
   * This is what switches the file tools on. Without a folder they are not
   * offered at all, so the model can only guess at file names, which the
   * Phase 0 gate measured at 0 out of 5.
   */
  const chooseFolder = async () => {
    const picked = await open({ directory: true, multiple: false, title: 'Choose this project’s folder' });
    if (typeof picked !== 'string') return;
    await updateProject(project.id, { workspace_root: picked });
    // The tool list depends on this, so make the picker reload it.
    useToolStore.setState({ loadedFor: null });
  };

  const clearFolder = async () => {
    await updateProject(project.id, { workspace_root: '' });
    useToolStore.setState({ loadedFor: null });
  };

  return (
    <div className="p-10 max-w-2xl mx-auto w-full">
      <h2 className="text-xl font-semibold text-zinc-800 mb-6 border-b border-zinc-100 pb-4">Project Settings</h2>
      
      <div className="mb-10">
        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase mb-4">Personality & Behavior</h3>
        
        <div className="flex items-start justify-between py-3 border-b border-zinc-100 last:border-0">
          <div className="flex-1 pr-8">
            <label htmlFor="project-persona" className="block text-sm font-medium text-zinc-800 mb-0.5">
              Project Persona
            </label>
            <p className="text-sm text-zinc-500 leading-relaxed max-w-md">
              Choose an AI persona for this project. This will override the global default persona.
            </p>
          </div>
          <div className="shrink-0 mt-0.5">
            <select
              id="project-persona"
              value={project.persona_id || ''}
              onChange={(e) => updateProject(project.id, { persona_id: e.target.value })}
              className="px-3 py-1.5 text-sm border border-zinc-200 rounded-lg outline-none focus:border-[var(--color-verdant-primary)] transition-colors text-zinc-700 w-52 bg-white cursor-pointer"
            >
              <option value="">Use Global Default ({defaultPersona?.name || 'Assistant'})</option>
              {personas.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="mb-10">
        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase mb-4">Memory</h3>
        <MemoryBlocks sessionId={null} projectId={project.id} />
      </div>

      <div className="mb-10">
        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase mb-4">Project Folder</h3>

        <div className="py-3">
          <div className="flex items-start justify-between gap-8">
            <div className="flex-1 pr-8">
              <span className="block text-sm font-medium text-zinc-800 mb-0.5">Folder on disk</span>
              <p className="text-sm text-zinc-500 leading-relaxed max-w-md">
                Give this project a folder and the model can read it: list folders, read files,
                search text, and find files by name. It can only read, and only inside this folder.
              </p>
            </div>
            <div className="shrink-0 mt-0.5 flex items-center gap-2">
              <button
                type="button"
                onClick={chooseFolder}
                className="flex items-center gap-2 px-3 py-1.5 text-sm border border-zinc-200 rounded-lg hover:border-zinc-300 hover:bg-zinc-50 transition-colors text-zinc-700"
              >
                <FolderOpen className="h-4 w-4 text-zinc-400" />
                {project.workspace_root ? 'Change' : 'Choose folder'}
              </button>
              {project.workspace_root && (
                <button
                  type="button"
                  onClick={clearFolder}
                  title="Remove the folder and turn the file tools off"
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {project.workspace_root ? (
            <p className="mt-3 px-3 py-2 bg-zinc-50 border border-zinc-100 rounded-lg text-xs font-mono text-zinc-600 break-all">
              {project.workspace_root}
            </p>
          ) : (
            <p className="mt-3 text-xs text-zinc-400">
              No folder set, so the file tools are hidden for this project&apos;s chats.
            </p>
          )}
        </div>
      </div>

    </div>
  );
}
