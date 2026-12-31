import { useState } from 'react';
import { Download, FileDown, FileText, FileType, FolderOpen } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Spinner } from '@/components/ui/spinner';
import { useUiStore } from '@/stores/uiStore';
import { FORMAT_LABEL, cleanFileName, downloadDocument, saveDocumentAs, type DocFormat } from './SaveAnswerMenu';

/** A document the model made with the `create_file` tool. */
export interface MadeFile {
  id: string;
  title: string;
  format: DocFormat;
  content: string;
}

export const FILE_ICON: Record<DocFormat, typeof FileText> = { pdf: FileDown, docx: FileText, md: FileType };

/**
 * The documents made in one answer, from its `create_file` calls. A call whose
 * result is an error (bad arguments) made nothing, so it shows no card.
 */
export function madeFiles(events: { type: string; calls?: any[]; results?: any[] }[]): MadeFile[] {
  const files: MadeFile[] = [];
  for (const ev of events) {
    if (ev.type !== 'tool_call') continue;
    for (const call of ev.calls ?? []) {
      if (call?.function?.name !== 'create_file') continue;
      let args = call.function.arguments;
      try {
        if (typeof args === 'string') args = JSON.parse(args);
      } catch {
        continue;
      }
      const result = ev.results?.find((r: any) => r.tool_call_id === call.id) ?? ev.results?.[0];
      if (!result || String(result.content).includes('"error"')) continue;
      const format = String(args?.format ?? '').toLowerCase().replace(/^\./, '') as DocFormat;
      if (!(format in FORMAT_LABEL) || !args?.content) continue;
      files.push({ id: call.id ?? `${files.length}`, title: String(args.title || 'Document'), format, content: String(args.content) });
    }
  }
  return files;
}

export const fileName = (f: MadeFile) => `${cleanFileName(f.title) || 'Document'}.${f.format}`;

function useSaving() {
  const [busy, setBusy] = useState<'download' | 'save' | null>(null);
  const run = (kind: 'download' | 'save', f: MadeFile) => async () => {
    setBusy(kind);
    try {
      await (kind === 'download' ? downloadDocument : saveDocumentAs)(f.content, f.title, f.format);
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export function SaveButtons({ file, size = 'sm' }: { file: MadeFile; size?: 'sm' | 'default' }) {
  const { busy, run } = useSaving();
  return (
    <>
      <Button variant="outline" size={size} disabled={!!busy} onClick={run('download', file)}>
        {busy === 'download' ? <Spinner /> : <Download />}
        Download
      </Button>
      <Button variant="ghost" size={size} disabled={!!busy} onClick={run('save', file)}>
        {busy === 'save' ? <Spinner /> : <FolderOpen />}
        Save as
      </Button>
    </>
  );
}

/** A card for one made file: click to open it, or save it straight away. */
export function FileCard({ file }: { file: MadeFile }) {
  const Icon = FILE_ICON[file.format];
  const name = fileName(file);
  return (
    <Item variant="outline" className="relative max-w-2xl flex-nowrap bg-card hover:bg-accent/50">
      <ItemMedia variant="icon">
        <Icon />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full">
          {/* The whole card opens the file; the save buttons sit above it. */}
          <Button
            variant="link"
            className="h-auto min-w-0 justify-start p-0 text-foreground after:absolute after:inset-0 hover:no-underline"
            onClick={() => useUiStore.getState().openFile({ id: file.id, name, made: file })}
            title={`Open ${name}`}
          >
            <span className="truncate">{name}</span>
          </Button>
        </ItemTitle>
        <ItemDescription>{FORMAT_LABEL[file.format]}, click to open</ItemDescription>
      </ItemContent>
      <ItemActions className="relative z-10 shrink-0">
        <SaveButtons file={file} />
      </ItemActions>
    </Item>
  );
}
