import { useState } from 'react';
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { plainDollars } from './dollars';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { Check, Copy, Download, FileText, FileType, FileDown, ShareIcon } from '@/components/icons';
import { toast } from 'sonner';
import { codeExtension } from '@/components/drafts/kinds';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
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
const writePdf = (markdown: string, path: string) =>
  drawAlone(markdown, async () => {
    await document.fonts.ready;
    await invoke('print_to_pdf', { path });
  });

/** Draw a Markdown text outside of the app, for as long as `use` needs it. */
async function drawAlone<T>(markdown: string, use: (host: HTMLElement) => Promise<T>): Promise<T> {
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
    return await use(host);
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Copy with its headings and lists for a mail or Word, and as plain text for everything else. */
export const copyDocument = (markdown: string) =>
  drawAlone(markdown, (host) =>
    navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([host.querySelector('article')!.innerHTML], { type: 'text/html' }),
        'text/plain': new Blob([markdown], { type: 'text/plain' }),
      }),
    ]),
  );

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
function FormatItems({ markdown, onChoose }: { markdown: string; onChoose: (f: DocFormat) => void }) {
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

const SHARE_ITEM = 'items-start gap-2.75 rounded-lg px-2.5 py-2 [&_svg]:mt-px [&_svg]:size-[18px]!';

/** How it goes out: as a copy, or as one of the files. `whole` has the words for a chat. */
function ShareItems({ markdown, title, whole, shortcut, onDone }: { markdown: string; title: string; whole?: boolean; shortcut?: boolean; onDone: () => void }) {
  const line = (Sign: typeof FileText, name: string, hint: string, run: () => Promise<unknown>, key?: string) => (
    <DropdownMenuItem key={name} className={SHARE_ITEM} onSelect={() => void run()}>
      <Sign />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="leading-snug font-medium">{name}</span>
        <span className="text-xs text-balance text-muted-foreground">{hint}</span>
      </span>
      {key && <DropdownMenuShortcut className="self-start pt-0.5 whitespace-nowrap">{key}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  );
  const copy = () => copyDocument(markdown).then(onDone, (e) => toast.error('Could not copy it', { description: String(e) }));
  const file = (format: DocFormat) => saveDocumentAs(markdown, title, format).then((path) => path && onDone());
  const [word, md, pdf] = OPTIONS;
  const n = sourceCount(markdown);
  return (
    <>
      {line(Copy, 'Copy', whole ? 'All questions and answers, to paste anywhere' : 'To paste into a mail or a message', copy)}
      <DropdownMenuSeparator className="mx-2.5 my-1.5" />
      {[word, pdf, md].map((o) => line(o.icon, FORMAT_LABEL[o.format], o.hint, () => file(o.format), shortcut && o.format === 'docx' ? 'Ctrl S' : undefined))}
      {n > 0 && (
        <p className="px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground">
          A list with {n === 1 ? 'its source' : `its ${n} sources`} is added at the end.
        </p>
      )}
    </>
  );
}

const useDone = () => {
  const [done, setDone] = useState(false);
  return [done, () => (setDone(true), void setTimeout(() => setDone(false), 2000))] as const;
};

/**
 * "Share" in the head of a chat (T11.49): the last answer or all of it, as a
 * copy or a file. There is no link to the web: the chats stay on this computer.
 */
export function ShareChat({ answer, whole, title, disabled, shortcut }: {
  answer: string | null;
  /** Made when it is asked for: a long chat is long. */
  whole: () => string;
  title: string;
  disabled?: boolean;
  /** Ctrl S saves the last answer now. */
  shortcut: boolean;
}) {
  const [part, setPart] = useState<'answer' | 'chat'>('answer');
  const [done, onDone] = useDone();
  const code = onlyCode(answer);
  const chat = part === 'chat' || !answer;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="bg-card" disabled={disabled} aria-label="Share" title="Share the last answer or the whole chat">
          {done ? <Check /> : <ShareIcon />}
          <span className="@max-lg/chat:hidden">Share</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} collisionPadding={8} className="w-84 rounded-[13px] p-1.5">
        <DropdownMenuRadioGroup value={chat ? 'chat' : 'answer'} onValueChange={(v) => setPart(v as typeof part)} aria-label="What to share" className="mx-0.5 mt-0.5 mb-1.5 flex gap-0.75 rounded-[10px] bg-foreground/3 p-0.75 dark:bg-muted">
          {(['answer', 'chat'] as const).map((p) => (
            <DropdownMenuPrimitive.RadioItem
              key={p}
              value={p}
              disabled={p === 'answer' && !answer}
              // The menu stays: what comes next is how.
              onSelect={(e) => e.preventDefault()}
              className="flex h-7 flex-1 cursor-pointer items-center justify-center rounded-[7px] text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[state=checked]:bg-foreground/8 data-[state=checked]:font-medium data-[state=checked]:text-foreground dark:data-[state=checked]:bg-foreground/13"
            >
              {p === 'answer' ? 'Last answer' : 'Whole chat'}
            </DropdownMenuPrimitive.RadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {code && !chat ? (
          <DropdownMenuItem className={SHARE_ITEM} onSelect={() => void saveTextAs(code.code, title, code.ext).then((path) => path && onDone())}>
            <Download />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="leading-snug font-medium">Save as .{code.ext}</span>
              <span className="text-xs text-muted-foreground">The code as a file of its own</span>
            </span>
            {shortcut && <DropdownMenuShortcut className="self-start pt-0.5">Ctrl S</DropdownMenuShortcut>}
          </DropdownMenuItem>
        ) : (
          <WholeOrAnswer key={String(chat)} text={chat ? whole : () => answer!} title={title} whole={chat} shortcut={shortcut && !chat} onDone={onDone} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function WholeOrAnswer({ text, title, whole, shortcut, onDone }: { text: () => string; title: string; whole: boolean; shortcut: boolean; onDone: () => void }) {
  const [markdown] = useState(text);
  return <ShareItems markdown={markdown} title={whole ? title : suggestTitle(markdown, title)} whole={whole} shortcut={shortcut} onDone={onDone} />;
}

/** The same for a draft, in its own tab. */
export function ShareDraft({ markdown, title, version }: { markdown: string; title: string; version: number }) {
  const [done, onDone] = useDone();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="size-7 aria-expanded:bg-accent" aria-label="Share this draft" title="Share this draft">
          {done ? <Check /> : <ShareIcon />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} collisionPadding={8} className="w-84 rounded-[13px] p-1.5">
        <DropdownMenuLabel className="truncate px-2.5 pt-1 pb-1.75 text-xs font-normal text-muted-foreground">
          {title}, version {version}
        </DropdownMenuLabel>
        <ShareItems markdown={markdown} title={title} shortcut onDone={onDone} />
      </DropdownMenuContent>
    </DropdownMenu>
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
