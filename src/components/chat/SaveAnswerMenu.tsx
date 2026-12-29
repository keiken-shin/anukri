import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { plainDollars } from './dollars';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { Check, ChevronDown, Download, FileText, FileType, FileDown } from '@/components/icons';
import { toast } from 'sonner';
import { codeExtension } from '@/components/drafts/kinds';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/**
 * An answer that is one block of code and nothing else, or null. As a Word
 * file it would be a page of code nobody can run, so it saves as itself (T9.28).
 */
export function onlyCode(markdown: string | null): { code: string; ext: string } | null {
  const m = markdown?.trim().match(/^```([^\n`]*)\n([\s\S]*?)\n?```$/);
  return m && !m[2].includes('\n```') ? { code: m[2], ext: codeExtension(m[1].trim()) } : null;
}

export type DocFormat = 'pdf' | 'docx' | 'md';

export const FORMAT_LABEL: Record<DocFormat, string> = { pdf: 'PDF', docx: 'Word document', md: 'Markdown' };

/**
 * A file name from the answer: its first heading, else `fallback` (the
 * chat's title), else its first words. An answer that is all code otherwise
 * gets named after its fence, such as "html".
 * Characters Windows refuses in a file name are dropped.
 */
export function suggestTitle(markdown: string, fallback?: string): string {
  const heading = headingOf(markdown);
  if (!heading && fallback?.trim()) return cleanFileName(fallback) || 'Answer';
  const firstLine = markdown.split('\n').find((l) => l.trim())?.replace(/[#*_`>|-]/g, ' ') ?? '';
  const raw = (heading ?? firstLine.split(/\s+/).filter(Boolean).slice(0, 8).join(' ')).replace(/[*_`]/g, '');
  return cleanFileName(raw) || 'Answer';
}

/** The answer's first heading, if it has one. */
function headingOf(markdown: string): string | undefined {
  return markdown.match(/^#{1,6}\s+(.+)$/m)?.[1];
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
            {plainDollars(markdown)}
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

/** The kinds of file "Open" may start. Code is never opened: a saved .js
 *  or .py file would run, not show. Mirrors `OPENABLE` in `core/docx.rs`. */
const OPENABLE = ['docx', 'md', 'pdf'];

/** "Saved", with the two things a person does next: open it, or find it. */
function saved(title: string, path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const folder = { label: 'Show in folder', onClick: () => void invoke('show_in_folder', { path }).catch((e) => toast.error(String(e))) };
  toast.success(title, {
    // The name only: a full path beside two buttons wraps into a column one
    // word wide, and "Show in folder" answers where it went.
    description: path.split(/[\\/]/).pop(),
    // Long enough to reach for a button: the default 4 s is gone before most people have read the path.
    duration: 10_000,
    ...(OPENABLE.includes(ext)
      ? { action: { label: ext === 'docx' ? 'Open in Word' : 'Open file', onClick: () => openSaved(path) }, cancel: folder }
      : { action: folder }),
  });
}

async function openSaved(path: string) {
  try {
    await invoke('open_saved_file', { path });
  } catch (e) {
    toast.error('Could not open the file', { description: e instanceof Error ? e.message : String(e) });
  }
}

function fail(e: unknown) {
  toast.error('Could not save the file', { description: e instanceof Error ? e.message : String(e) });
}

/** True while a Save window is open, so Ctrl S pressed again does not open a second. */
let asking = false;

/** Ask where to save, then write. Returns the path, or null when cancelled. */
export async function saveDocumentAs(markdown: string, title: string, format: DocFormat): Promise<string | null> {
  if (asking) return null;
  asking = true;
  let path: string | null;
  try {
    path = await save({
      defaultPath: `${cleanFileName(title) || 'Document'}.${format}`,
      filters: [{ name: FORMAT_LABEL[format], extensions: [format] }],
    });
  } finally {
    asking = false;
  }
  if (!path) return null;
  try {
    await writeDocument(markdown, title, format, path);
    saved('Saved', path);
    return path;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** Save a code draft as its own file, exactly as written. */
export const saveTextAs = (content: string, title: string, ext: string) => saveFileAs(title, ext, (path) => invoke('save_text', { path, content }));

/** Save a picture: one that was drawn, or one that was attached. */
export async function savePictureAs(picture: Blob, title: string, ext = 'png') {
  const base64 = await new Promise<string>((yes, no) => {
    const r = new FileReader();
    r.onload = () => yes(String(r.result).split(',')[1]);
    r.onerror = () => no(r.error);
    r.readAsDataURL(picture);
  });
  return saveFileAs(title, ext, (path) => invoke('save_picture', { path, base64 }));
}

async function saveFileAs(title: string, ext: string, write: (path: string) => Promise<unknown>): Promise<string | null> {
  if (asking) return null;
  asking = true;
  let path: string | null;
  try {
    path = await save({
      defaultPath: `${cleanFileName(title) || 'Draft'}.${ext}`,
      filters: [{ name: `.${ext} file`, extensions: [ext] }],
    });
  } finally {
    asking = false;
  }
  if (!path) return null;
  try {
    await write(path);
    saved('Saved', path);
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
    saved('Saved to Downloads', path);
    return path;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** Word first: it is what the team sends on. Each says what it is for, on
 *  the page, because a format name alone does not say which to pick. */
const OPTIONS: { format: DocFormat; hint: string; icon: typeof FileText }[] = [
  { format: 'docx', hint: 'Real headings, lists and tables you can edit', icon: FileText },
  { format: 'md', hint: 'Plain text for a wiki or a repository', icon: FileType },
  { format: 'pdf', hint: 'Fixed pages for sending or printing', icon: FileDown },
];

/** How many sources the saved file will list, read from the list
 *  `withSourceList` wrote, which holds only the ones the text cites. */
function sourceCount(markdown: string): number {
  const list = markdown.split(/^## Sources$/m)[1];
  return list ? (list.match(/^- \[\d+\]/gm) ?? []).length : 0;
}

/** The three formats, with what each is for, and what the file will hold. */
/** `shortcut`: only where Ctrl S saves this same answer, the latest one. */
function FormatItems({ markdown, onChoose, shortcut }: { markdown: string; onChoose: (f: DocFormat) => void; shortcut?: boolean }) {
  const n = sourceCount(markdown);
  return (
    <>
      {OPTIONS.map((o) => (
        <DropdownMenuItem key={o.format} onSelect={() => onChoose(o.format)} className="items-start py-2">
          <o.icon className="mt-0.5" />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">{FORMAT_LABEL[o.format]}</span>
            <span className="text-xs text-muted-foreground">{o.hint}</span>
          </span>
          {shortcut && o.format === 'docx' && <DropdownMenuShortcut className="self-start whitespace-nowrap pt-0.5">Ctrl S</DropdownMenuShortcut>}
        </DropdownMenuItem>
      ))}
      {n > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            A Sources list with {n} {n === 1 ? 'entry' : 'entries'} is added at the end.
          </DropdownMenuLabel>
        </>
      )}
    </>
  );
}

/** Save one answer, asking where. Shows a tick for two seconds once saved. */
function useSave(markdown: string, fallbackTitle?: string) {
  const [saved, setSaved] = useState(false);
  const choose = async (format: DocFormat) => {
    if (await saveDocumentAs(markdown, suggestTitle(markdown, fallbackTitle), format)) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  };
  return { saved, choose };
}

/**
 * The chat's own "Save as Word": always on screen in the chat header, for
 * the latest answer, because saving is the team's main output and an icon
 * that appears only on hover is not found. The arrow holds the other formats.
 */
export function SaveAsWordButton({ markdown, title, disabled }: { markdown: string | null; title?: string; disabled?: boolean }) {
  const { saved, choose } = useSave(markdown ?? '', title);
  const off = disabled || !markdown;
  const code = onlyCode(markdown);
  if (code) {
    return (
      <Button variant="outline" size="sm" disabled={off} onClick={() => saveTextAs(code.code, title ?? 'Answer', code.ext)} title="Save the latest answer (Ctrl S)">
        <Download />
        Save as .{code.ext}
      </Button>
    );
  }
  return (
    <ButtonGroup aria-label="Save the latest answer" >
      <Button variant="outline" size="sm" disabled={off} onClick={() => choose('docx')} title="Save the latest answer as a Word document (Ctrl S)">
        {saved ? <Check /> : <FileText />}
        Save as Word
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm" disabled={off} aria-label="Other formats">
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[22rem]">
          <FormatItems markdown={markdown ?? ''} onChoose={choose} shortcut />
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}

/** "Save as" under one answer, for an answer that is not the latest. */
export function SaveAnswerMenu({ markdown }: { markdown: string }) {
  const { saved, choose } = useSave(markdown);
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
      <DropdownMenuContent side="top" align="start" className="w-[22rem]">
        <FormatItems markdown={markdown} onChoose={choose} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
