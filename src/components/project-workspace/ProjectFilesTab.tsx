import React, { useState, useEffect } from 'react';
import { FileText, Plus, Trash2, Sparkles, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { readFile } from '@tauri-apps/plugin-fs';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProviderStore } from '@/stores/providerStore';
import { providerRegistry } from '@/providers/registry';
import { summarizeFile } from '@/services/sessionContext';
import {
  DOC_EXTS, INLINE_MAX_CHARS, getDocuments, indexDocument, type DocumentInfo,
} from '@/services/documents';
import { ReadState } from '@/components/documents/ReadState';
import type { IncludeMode, Project, ProjectFile } from '@/types';
import { LinkedFolder } from './LinkedFolder';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';

const MODE_LABEL: Record<IncludeMode, string> = {
  search: 'Search',
  inline: 'Whole file',
  summary: 'Summary',
  reference: 'Only when asked',
};

const MODE_HELP: Record<IncludeMode, string> = {
  inline: 'The whole file goes into every chat in this project.',
  search: 'Only the passages that match each question go in. Best for long documents.',
  summary: 'Only the summary goes in.',
  reference: 'Never sent on its own. The assistant can still search it when asked.',
};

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
      toast.error('No model server set up', { description: 'Add your Ollama address in Settings, under Models.' });
      return;
    }
    
    // The same address as the chat: on a team setup Ollama runs on another
    // machine, and a localhost fallback would miss it.
    const ollamaProvider = providerRegistry.createOllama(defaultProvider.id, settings.ollama_host || defaultProvider.endpoint);
    
    const model = settings.extraction_model || activeModelId;
    if (!model) {
      toast.error('No model chosen', { description: 'Choose a default model in Settings, under Models.' });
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
      toast.error('Could not summarize the file', { description: e instanceof Error ? e.message : String(e) });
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
        toast.error(`Could not add ${path.split(/[\\/]/).pop()}`, { description: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-10 py-8">
      <Field>
        <FieldLabel htmlFor="project-instructions">Instructions</FieldLabel>
        <FieldDescription>The goal, voice and limits of this project. They go into every chat here.</FieldDescription>
        <Textarea
          id="project-instructions"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          onBlur={handleSaveInstructions}
          placeholder="Answer from the HP-400 manuals. Cite the page for every value."
          rows={4}
          className="resize-y"
        />
      </Field>

      <LinkedFolder project={project} />

      <FieldSet>
        <FieldLegend variant="label">Files</FieldLegend>
        <FieldDescription>
          PDF, Word, Excel and text files. Long documents are searched: only the passages that match each question go
          to the model.
        </FieldDescription>
        <div className="flex items-center gap-4">
          <Button onClick={handleAddFile}>
            <Plus />
            Add files
          </Button>
          <Field orientation="horizontal" className="w-auto">
            <Checkbox id="auto-summarize" checked={autoSummarize} onCheckedChange={(v) => setAutoSummarize(v === true)} />
            <FieldLabel htmlFor="auto-summarize" className="font-normal">
              Summarize new files
            </FieldLabel>
          </Field>
        </div>

        {files.length === 0 ? (
          <Empty className="border border-dashed py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText />
              </EmptyMedia>
              <EmptyTitle className="text-sm">No files added</EmptyTitle>
              <EmptyDescription className="text-xs">Add files here, or link a folder above.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="divide-y rounded-lg border">
            {files.map((f) => (
              <Collapsible
                key={f.id}
                open={!!expandedSummary[f.id] && !!f.summary}
                onOpenChange={(o) => setExpandedSummary((prev) => ({ ...prev, [f.id]: o }))}
              >
                <Item size="sm" className="group rounded-none">
                  <CollapsibleTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={!f.summary}
                      aria-label={f.summary ? `Show the summary of ${f.name}` : 'No summary yet'}
                      title={f.summary ? 'Show the summary' : 'No summary yet'}
                      className="group/sum text-muted-foreground"
                    >
                      <ChevronRight className="transition-transform group-data-[state=open]/sum:rotate-90" />
                    </Button>
                  </CollapsibleTrigger>
                  <ItemMedia variant="icon">
                    <FileText />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle className="w-full truncate font-normal">{f.name}</ItemTitle>
                    <ItemDescription>
                      <ReadState doc={docs[f.object_id]} size={f.size} onRetry={() => readDocument(f)} />
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Select
                      value={f.include_mode || 'inline'}
                      onValueChange={(v) => updateProjectFileMode(f.project_id, f.id, v as IncludeMode)}
                    >
                      {/* The label alone, not `SelectValue`: the item now
                          carries its explanation too, and that belongs in the
                          open menu, not squeezed into a 9rem button. */}
                      <SelectTrigger size="sm" className="h-7 w-36 text-xs" aria-label={`How ${f.name} is used`}>
                        {MODE_LABEL[(f.include_mode || 'inline') as IncludeMode]}
                      </SelectTrigger>
                      {/* T7.5 `GivenAs`, need 4 of the brief: the four ways a
                          document is given to the model were not explained.
                          The words existed, as a `title` - a tooltip that
                          needs a hover and a wait, and never shows on a
                          keyboard. They are on the page now, where the choice
                          is made, and cost nothing when the menu is shut. */}
                      {/* `position="popper"`, not the default "item-aligned":
                          that mode lays the chosen item over the trigger, and
                          with two-line items the sum put the whole menu off
                          the bottom of the window. Measured at left 0, top 800
                          in an 800px-tall window - invisible. */}
                      <SelectContent position="popper" align="end" className="max-w-80">
                        {(Object.keys(MODE_LABEL) as IncludeMode[]).map((m) => (
                          <SelectItem key={m} value={m} className="items-start py-2">
                            <span className="flex flex-col gap-0.5">
                              <span>{MODE_LABEL[m]}</span>
                              <span className="text-xs leading-snug text-wrap text-muted-foreground">{MODE_HELP[m]}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => handleSummarize(f)}
                      disabled={summarizing[f.id]}
                      aria-label={`Summarize ${f.name}`}
                      title="Summarize"
                      className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-100"
                    >
                      {summarizing[f.id] ? <Spinner /> : <Sparkles />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => deleteProjectFile(f.project_id, f.id)}
                      aria-label={`Remove ${f.name}`}
                      title="Remove"
                      className="text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100"
                    >
                      <Trash2 />
                    </Button>
                  </ItemActions>
                </Item>
                <CollapsibleContent>
                  <p className="mx-3 mb-3 ml-12 rounded-md bg-muted/50 p-3 text-xs whitespace-pre-wrap text-muted-foreground">
                    {f.summary}
                  </p>
                </CollapsibleContent>
              </Collapsible>
            ))}
          </ItemGroup>
        )}
      </FieldSet>
    </div>
  );
}