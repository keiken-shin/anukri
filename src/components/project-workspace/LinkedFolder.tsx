import { useCallback, useEffect, useState } from 'react';
import { Folder, FolderOpen, Loader2, RefreshCw, X } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useProjectStore } from '@/stores/projectStore';
import { describeDocument, getDocuments, indexDocument, syncFolder, type DocumentInfo, type SyncReport } from '@/services/documents';
import type { Project } from '@/types';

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
  };

  const unlink = async () => {
    await updateProject(project.id, { workspace_root: '' });
  };

  const failed = docs.filter((d) => d.status === 'failed');
  const ready = docs.filter((d) => d.status === 'ready').length;

  return (
    <div>
      <div className="text-[10px] font-semibold tracking-widest uppercase text-zinc-400 mb-2">
        Folder <span className="font-normal lowercase tracking-normal">- read in place, never changed</span>
      </div>
      {!root ? (
        <div className="flex items-center gap-4">
          <button
            onClick={choose}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border border-zinc-200 text-zinc-800 hover:bg-zinc-50 transition-colors"
          >
            <FolderOpen className="h-4 w-4" /> Link a folder
          </button>
          <p className="text-xs text-zinc-400">
            Every PDF, Word, Excel and text file in it, and in its subfolders, becomes searchable.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-200">
          <div className="flex items-center gap-3 px-3 py-2.5">
            <Folder className="h-4 w-4 text-zinc-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm text-zinc-800 truncate" title={root}>{root}</div>
              <div className="text-xs text-zinc-400 mt-0.5" role="status">
                {docs.length === 0 && !reading
                  ? 'No readable files found.'
                  : `${docs.length} ${docs.length === 1 ? 'file' : 'files'} · ${ready} ready`}
                {reading > 0 && (
                  <span className="inline-flex items-center gap-1 ml-1.5 text-zinc-500">
                    <Loader2 className="h-3 w-3 animate-spin" /> {reading} reading
                  </span>
                )}
                {failed.length > 0 && <span className="ml-1.5 text-red-600">· {failed.length} could not be read</span>}
                {report?.capped && <span className="ml-1.5 text-amber-700">· only the first 3,000 files are used</span>}
              </div>
            </div>
            <button
              onClick={sync}
              className="flex items-center gap-1 px-2 py-1 text-xs rounded-md text-zinc-600 hover:bg-zinc-100 transition-colors"
              title="Read new and changed files now"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync now
            </button>
            <button
              onClick={choose}
              className="px-2 py-1 text-xs rounded-md text-zinc-600 hover:bg-zinc-100 transition-colors"
            >
              Change
            </button>
            <button
              onClick={unlink}
              className="p-1 rounded-md text-zinc-400 hover:text-red-600 hover:bg-red-50 transition-colors"
              aria-label="Unlink folder"
              title="Unlink: the files stay on disk; the app forgets what it read"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {error && <div className="px-3 pb-2 text-xs text-red-600" role="alert">{error}</div>}
          {docs.length > 0 && (
            <ul className="max-h-56 overflow-auto border-t border-zinc-100 py-1 custom-scrollbar">
              {docs.map((d) => (
                <li key={d.object_id} className="flex items-baseline gap-2 px-3 py-1 text-xs">
                  <span className="truncate text-zinc-700" title={d.name}>{d.name}</span>
                  <span className="ml-auto shrink-0 text-zinc-400">
                    {d.status === 'reading' && 'Reading…'}
                    {d.status === 'ready' && describeDocument(d)}
                    {d.status === 'failed' && (
                      <span className="text-red-600" title={d.error ?? ''}>
                        Could not be read ·{' '}
                        <button
                          onClick={() => indexDocument(d.object_id, d.name).finally(refresh)}
                          className="underline underline-offset-2 hover:text-red-800"
                        >
                          Try again
                        </button>
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
