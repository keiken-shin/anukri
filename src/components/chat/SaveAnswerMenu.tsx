import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { Check, Download, FileText, FileType, FileDown } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type DocFormat = 'pdf' | 'docx' | 'md';

export const FORMAT_LABEL: Record<DocFormat, string> = { pdf: 'PDF', docx: 'Word document', md: 'Markdown' };

/**
 * A file name from the answer: its first heading, else its first words.
 * Characters Windows refuses in a file name are dropped.
 */
export function suggestTitle(markdown: string): string {
  const heading = markdown.match(/^#{1,6}\s+(.+)$/m)?.[1];
  const firstLine = markdown.split('\n').find((l) => l.trim())?.replace(/[#*_`>|-]/g, ' ') ?? '';
  const raw = (heading ?? firstLine.split(/\s+/).filter(Boolean).slice(0, 8).join(' ')).replace(/[*_`]/g, '');
  return cleanFileName(raw) || 'Answer';
}

export function cleanFileName(raw: string): string {
  return raw.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
}

/**
 * PDF: the document is rendered alone into `#print-root` (the print rules in
 * index.css hide the rest of the app) and WebView2's print engine writes it
 * straight to `path`. That engine lays out every script and font the screen
 * can show, which a hand-written PDF would not.
 */
async function writePdf(markdown: string, path: string) {
  const host = document.createElement('div');
  host.id = 'print-root';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <article>
          <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
            {markdown}
          </ReactMarkdown>
        </article>
      )
    );
    await document.fonts.ready;
    await invoke('print_to_pdf', { path });
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Write a Markdown document to `path` as PDF, Word or Markdown. */
export async function writeDocument(markdown: string, title: string, format: DocFormat, path: string) {
  if (format === 'pdf') await writePdf(markdown, path);
  else await invoke('save_answer', { markdown, title, format, path });
}

function fail(e: unknown) {
  toast.error('Could not save the file', { description: e instanceof Error ? e.message : String(e) });
}

/** Ask where to save, then write. Returns the path, or null when cancelled. */
export async function saveDocumentAs(markdown: string, title: string, format: DocFormat): Promise<string | null> {
  const path = await save({
    defaultPath: `${cleanFileName(title) || 'Document'}.${format}`,
    filters: [{ name: FORMAT_LABEL[format], extensions: [format] }],
  });
  if (!path) return null;
  try {
    await writeDocument(markdown, title, format, path);
    toast.success('File saved', { description: path, action: { label: 'Show in folder', onClick: () => revealItemInDir(path) } });
    return path;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** Save to the Downloads folder under a name no other file there has. */
export async function downloadDocument(markdown: string, title: string, format: DocFormat): Promise<string | null> {
  try {
    const path = await invoke<string>('download_path', { fileName: `${cleanFileName(title) || 'Document'}.${format}` });
    await writeDocument(markdown, title, format, path);
    toast.success('Saved to Downloads', { description: path, action: { label: 'Show in folder', onClick: () => revealItemInDir(path) } });
    return path;
  } catch (e) {
    fail(e);
    return null;
  }
}

const OPTIONS: { format: DocFormat; hint: string; icon: typeof FileText }[] = [
  { format: 'docx', hint: '.docx', icon: FileText },
  { format: 'md', hint: '.md', icon: FileType },
  { format: 'pdf', hint: '.pdf', icon: FileDown },
];

/** "Save as" for one answer: Word, Markdown or PDF. */
export function SaveAnswerMenu({ markdown }: { markdown: string }) {
  const [saved, setSaved] = useState(false);

  const choose = async (format: DocFormat) => {
    if (await saveDocumentAs(markdown, suggestTitle(markdown), format)) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label="Save answer as a file"
          title="Save as Word, Markdown or PDF"
        >
          {saved ? <Check /> : <Download />}
        </Button>
      </DropdownMenuTrigger>
      {/* Upward: the button sits just above the chat box, which floats over
          the bottom of the chat, so a menu opening down landed on it. */}
      <DropdownMenuContent side="top" align="start" className="w-52">
        {OPTIONS.map((o) => (
          <DropdownMenuItem key={o.format} onSelect={() => choose(o.format)}>
            <o.icon />
            {FORMAT_LABEL[o.format]}
            <DropdownMenuShortcut>{o.hint}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
