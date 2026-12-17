import { useCallback, useEffect, useState } from 'react';
import { Folder, FolderOpen, RefreshCw, X } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useProjectStore } from '@/stores/projectStore';
import { useToolStore } from '@/stores/toolStore';
import { describeDocument, getDocuments, indexDocument, syncFolder, type DocumentInfo, type SyncReport } from '@/services/documents';
import type { Project } from '@/types';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ScrollArea } from '@/components/ui/scroll-area';
import { FieldDescription, FieldLegend, FieldSet } from '@/components/ui/field';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';

/** How often the list is refreshed while files are being read. */
const POLL_MS = 2000;

/**
 * A folder the project reads its documents from, in place: nothing is
 * copied, and the app never writes to it. New and changed files are read
 * when the project opens, at start-up, and on "Sync now".
 */
export function LinkedFolder({ project }: { project: Project }) {
  const { updateProject } = useProjectStore();
  const root = project.workspace_root || '';
  const [docs, setDocs] = useState<DocumentInfo[]>([]);
  const [report, setReport] = useState<SyncReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const rows = await getDocuments(project.id);
    setDocs(rows.filter((d) => d.path).sort((a, b) => a.name.localeCompare(b.name)));
  }, [project.id]);

  const sync = useCallback(async () => {
    setError(null);
    try {
      setReport(await syncFolder(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    await refresh();
  }, [project.id, refresh]);

  // Opening the project picks up what changed in the folder.
  useEffect(() => {
    sync();
  }, [sync, root]);

  const reading = docs.filter((d) => d.status === 'reading').length;
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [reading, refresh]);

  const choose = async () => {
    const picked = await open({ directory: true, defaultPath: root || undefined });
    if (typeof picked !== 'string' || picked === root) return;
    await updateProject(project.id, { workspace_root: picked });
    // The file tools depend on the folder, so the tool menu must ask again.
    useToolStore.setState({ loadedFor: null });
  };

  const unlink = async () => {
    await updateProject(project.id, { workspace_root: '' });
    useToolStore.setState({ loadedFor: null });
  };

  const failed = docs.filter((d) => d.status === 'failed');
  const ready = docs.filter((d) => d.status === 'ready').length;

  return (
    <FieldSet>
      <FieldLegend variant="label">Folder</FieldLegend>
      <FieldDescription>Read in place and never changed. Every PDF, Word, Excel and text file in it, and in its subfolders, becomes searchable.</FieldDescription>
      {!root ? (
        <div>
          <Button variant="outline" onClick={choose}>
            <FolderOpen />
            Link a folder
          </Button>
        </div>
      ) : (
        <div className="rounded-lg border">
          <Item size="sm" className="rounded-b-none">
            <ItemMedia variant="icon">
              <Folder />
            </ItemMedia>
            <ItemContent className="min-w-0">
              {/* ItemTitle is a flex box, where an ellipsis never shows, so
                  the path gets its own span to cut with "...". */}
              <ItemTitle className="w-full font-normal" title={root}>
                <span className="truncate">{root}</span>
              </ItemTitle>
              <ItemDescription role="status" className="flex flex-wrap items-center gap-x-1.5">
                {docs.length === 0 && !reading
                  ? 'No readable files found.'
                  : `${docs.length} ${docs.length === 1 ? 'file' : 'files'} · ${ready} ready`}
                {reading > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Spinner className="size-3" /> {reading} reading
                  </span>
                )}
                {failed.length > 0 && <span className="text-destructive">· {failed.length} could not be read</span>}
                {report?.capped && <span className="text-warning">· only the first 3,000 files are used</span>}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button variant="ghost" size="sm" onClick={sync} title="Read new and changed files now">
                <RefreshCw />
                Sync now
              </Button>
              <Button variant="ghost" size="sm" onClick={choose}>
                Change
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={unlink}
                aria-label="Unlink folder"
                title="Unlink: the files stay on disk; the app forgets what it read"
                className="hover:bg-destructive/10 hover:text-destructive"
              >
                <X />
              </Button>
            </ItemActions>
          </Item>
          {error && (
            <p className="px-3 pb-2 text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
          {docs.length > 0 && (
            <ScrollArea className="border-t [&>[data-slot=scroll-area-viewport]]:max-h-56">
              <ul className="py-1">
                {docs.map((d) => (
                  <li key={d.object_id} className="flex items-baseline gap-2 px-3 py-1 text-xs">
                    <span className="truncate" title={d.name}>
                      {d.name}
                    </span>
                    <span className="ml-auto shrink-0 text-muted-foreground">
                      {d.status === 'reading' && 'Reading'}
                      {d.status === 'ready' && describeDocument(d)}
                      {d.status === 'failed' && (
                        <span className="text-destructive" title={d.error ?? ''}>
                          Could not be read ·{' '}
                          <Button
                            variant="link"
                            size="sm"
                            onClick={() => indexDocument(d.object_id, d.name).finally(refresh)}
                            className="h-auto p-0 text-xs text-destructive"
                          >
                            Try again
                          </Button>
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          )}
        </div>
      )}
    </FieldSet>
  );
}