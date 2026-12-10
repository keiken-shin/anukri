import React, { useState, useEffect } from 'react';
import { FileText, Plus, Trash2, Sparkles, ChevronRight, ChevronDown, Loader2 } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { readFile } from '@tauri-apps/plugin-fs';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { providerRegistry } from '@/providers/registry';
import { summarizeFile } from '@/services/sessionContext';
import {
  DOC_EXTS, INLINE_MAX_CHARS, describeDocument, getDocuments, indexDocument, type DocumentInfo,
} from '@/services/documents';
import type { IncludeMode, Project, ProjectFile } from '@/types';
import { LinkedFolder } from './LinkedFolder';

const MODE_HELP: Record<IncludeMode, string> = {
  inline: 'The whole file goes into every chat in this project.',
  search: 'Only the passages that match each question go in. Best for long documents.',
  summary: 'Only the summary goes in.',
  reference: 'Never sent on its own. The assistant can still search it when asked.',
};

/** One line under a file's name: what the reader made of it. */
function FileStatus({ doc, size, onRetry }: { doc?: DocumentInfo; size: number; onRetry: () => void }) {
  const kb = `${(size / 1024).toFixed(1)} KB`;
  if (!doc) return <div className="text-xs text-zinc-400 mt-0.5">{kb}</div>;
  if (doc.status === 'reading') {
    return (
      <div className="flex items-center gap-1.5 text-xs text-zinc-500 mt-0.5" role="status">
        <Loader2 className="h-3 w-3 animate-spin" /> Reading…
      </div>
    );
  }
  if (doc.status === 'failed') {
    return (
      <div className="text-xs text-red-600 mt-0.5" role="alert">
        {doc.error || 'Could not be read.'}{' '}
        <button onClick={onRetry} className="underline underline-offset-2 hover:text-red-800">
          Try again
        </button>
      </div>
    );
  }
  return <div className="text-xs text-zinc-400 mt-0.5">{kb} · {describeDocument(doc)}</div>;
}

function emptyDoc(file: ProjectFile): DocumentInfo {
  return { object_id: file.object_id, owner: file.project_id, name: file.name, status: 'reading', error: null, pages: 0, chars: 0, chunks: 0, embed_model: null, path: null };
}

interface ProjectFilesTabProps {
  project: Project;
  files: ProjectFile[];
}

export function ProjectFilesTab({ project, files }: ProjectFilesTabProps) {
  const { updateProject, addProjectFile, deleteProjectFile, updateProjectFileMode, updateProjectFileSummary } = useProjectStore();
  const { settings } = useSettingsStore();
  const { providers, activeModelId } = useProviderStore();
  
  const [instructions, setInstructions] = useState('');
  const [autoSummarize, setAutoSummarize] = useState(false);
  const [summarizing, setSummarizing] = useState<Record<string, boolean>>({});
  const [expandedSummary, setExpandedSummary] = useState<Record<string, boolean>>({});
  // What the document reader made of each file, by object id.
  const [docs, setDocs] = useState<Record<string, DocumentInfo>>({});

  useEffect(() => {
    setInstructions(project.instructions || '');
  }, [project.instructions]);

  useEffect(() => {
    getDocuments(project.id)
      .then((rows) => setDocs(Object.fromEntries(rows.map((d) => [d.object_id, d]))))
      .catch((e) => console.error('Could not load document status:', e));
  }, [project.id]);

  const readDocument = async (file: ProjectFile) => {
    setDocs((d) => ({ ...d, [file.object_id]: { ...(d[file.object_id] ?? emptyDoc(file)), status: 'reading', error: null } }));
    try {
      const doc = await indexDocument(file.object_id, file.name, project.id);
      setDocs((d) => ({ ...d, [file.object_id]: doc }));
      return doc;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      setDocs((d) => ({ ...d, [file.object_id]: { ...(d[file.object_id] ?? emptyDoc(file)), status: 'failed', error } }));
      return null;
    }
  };

  const handleSaveInstructions = async () => {
    if (instructions !== (project.instructions || '')) {
      await updateProject(project.id, { instructions });
    }
  };

  const handleSummarize = async (file: ProjectFile) => {
    if (summarizing[file.id]) return;
    
    // The seeded row's id is `provider-ollama-default`, never `ollama`, so the
    // old lookup by id always failed. Pick the provider the way the chat does.
    const defaultProvider = providers.find((p) => p.is_default) || providers[0];
    if (!defaultProvider) {
      alert("Ollama provider not found. Please ensure it is enabled in Settings.");
      return;
    }
    
    const ollamaProvider = providerRegistry.createOllama(defaultProvider.id, settings.ollama_host || 'http://localhost:11434');
    
    const model = settings.extraction_model || activeModelId;
    if (!model) {
      alert("No model selected. Please select an active model in Settings or the chat header.");
      return;
    }

    setSummarizing(prev => ({ ...prev, [file.id]: true }));
    try {
      // The extracted text for anything the reader has seen (a PDF's raw bytes
      // are not text); the stored object only for files added before it.
      const text =
        (await invoke<string | null>('get_document_text', { objectId: file.object_id })) ??
        (await invoke<string>('read_object_text', { id: file.object_id }));
      const summary = await summarizeFile(text, ollamaProvider, model);
      if (summary) {
        await updateProjectFileSummary(project.id, file.id, summary);
        setExpandedSummary(prev => ({ ...prev, [file.id]: true }));
      }
    } catch (e) {
      console.error('Failed to summarize file:', e);
      alert(`Summarization failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSummarizing(prev => ({ ...prev, [file.id]: false }));
    }
  };

  const handleAddFile = async () => {
    const selected = await open({ multiple: true, filters: [{ name: 'Documents', extensions: DOC_EXTS }] });
    if (!selected) return;
    for (const path of Array.isArray(selected) ? selected : [selected]) {
      try {
        const bytes = await readFile(path);
        const name = path.split(/[\\/]/).pop() || path;
        const ext = name.includes('.') ? name.split('.').pop()! : '';

        const objectId = await invoke<string>('store_object', { data: Array.from(bytes) });
        const file = await addProjectFile(project.id, name, ext, bytes.length, objectId);
        const doc = await readDocument(file);
        // A long document would crowd every prompt, so it is searched instead.
        // The user can still switch it to "whole file".
        if (doc && doc.chars > INLINE_MAX_CHARS) {
          await updateProjectFileMode(project.id, file.id, 'search');
        }
        if (doc && autoSummarize) handleSummarize(file);
      } catch (e) {
        console.error('Failed to add file:', e);
        alert(`Could not add ${path}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };

  return (
    <div className="px-10 py-8 max-w-3xl mx-auto w-full flex flex-col gap-8">
      {/* Project instructions (shared context) */}
      <div>
        <div className="text-[10px] font-semibold tracking-widest uppercase text-zinc-400 mb-2">
          Instructions <span className="font-normal lowercase tracking-normal">— shared with every session</span>
        </div>
        <textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          onBlur={handleSaveInstructions}
          placeholder="Describe the project's goal, voice, constraints — injected into every chat here."
          rows={4}
          className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-lg outline-none focus:border-zinc-300 text-zinc-800 resize-y"
        />
      </div>

      <LinkedFolder project={project} />

      <div>
        <div className="flex items-center gap-4 mb-5">
          <button
            onClick={handleAddFile}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            <Plus className="h-4 w-4" /> Add file
          </button>
          <label className="flex items-center gap-2 text-sm text-zinc-600 cursor-pointer">
            <input 
              type="checkbox" 
              checked={autoSummarize} 
              onChange={(e) => setAutoSummarize(e.target.checked)} 
              className="size-4 rounded border-zinc-300 accent-primary"
            />
            Auto-summarize new files
          </label>
        </div>
        <p className="text-xs text-zinc-400 mb-4">
          PDF, Word, Excel and text files. Long documents are searched: only the passages that
          match each question go to the model.
        </p>
        {files.length === 0 ? (
          <div className="text-sm text-zinc-400 py-6 text-center">No uploaded files yet.</div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {files.map((f) => (
              <div key={f.id} className="flex flex-col py-3 group">
                <div className="flex items-center gap-3">
                  <button 
                    onClick={() => setExpandedSummary(prev => ({ ...prev, [f.id]: !prev[f.id] }))}
                    className="p-1 text-zinc-400 hover:text-zinc-600 rounded disabled:opacity-50"
                    disabled={!f.summary}
                    title={f.summary ? "Toggle summary view" : "No summary available"}
                  >
                    {expandedSummary[f.id] ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>
                  <FileText className="h-4 w-4 text-zinc-400 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-zinc-800 truncate">{f.name}</span>
                      <select
                        value={f.include_mode || 'inline'}
                        onChange={(e) => updateProjectFileMode(f.project_id, f.id, e.target.value as IncludeMode)}
                        aria-label={`How ${f.name} is used`}
                        className="text-[10px] bg-transparent border border-zinc-200 rounded px-1 py-0.5 text-zinc-500 hover:border-zinc-300 outline-none cursor-pointer"
                        title={MODE_HELP[f.include_mode || 'inline']}
                      >
                        <option value="search">Search</option>
                        <option value="inline">Whole file</option>
                        <option value="summary">Summary</option>
                        <option value="reference">Only when asked</option>
                      </select>
                    </div>
                    <FileStatus
                      doc={docs[f.object_id]}
                      size={f.size}
                      onRetry={() => readDocument(f)}
                    />
                  </div>
                  <button
                    onClick={() => handleSummarize(f)}
                    disabled={summarizing[f.id]}
                    className="p-1 rounded hover:bg-zinc-100 text-zinc-400 hover:text-emerald-600 opacity-0 group-hover:opacity-100 transition-all disabled:opacity-100 disabled:text-emerald-600"
                    title="Generate AI Summary"
                  >
                    {summarizing[f.id] ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  </button>
                  <button
                    onClick={() => deleteProjectFile(f.project_id, f.id)}
                    className="p-1 rounded hover:bg-red-50 text-zinc-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all"
                    title="Remove file"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {expandedSummary[f.id] && f.summary && (
                  <div className="ml-8 mt-2 p-3 bg-zinc-50 border border-zinc-100 rounded-md text-xs text-zinc-600 whitespace-pre-wrap">
                    {f.summary}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
