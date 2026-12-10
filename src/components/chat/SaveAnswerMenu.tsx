import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { Check, Download, FileText, FileType, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/**
 * A file name from the answer: its first heading, else its first words.
 * Characters Windows refuses in a file name are dropped.
 */
export function suggestTitle(markdown: string): string {
  const heading = markdown.match(/^#{1,6}\s+(.+)$/m)?.[1];
  const firstLine = markdown.split('\n').find((l) => l.trim())?.replace(/[#*_`>|-]/g, ' ') ?? '';
  const raw = (heading ?? firstLine.split(/\s+/).filter(Boolean).slice(0, 8).join(' ')).replace(/[*_`]/g, '');
  const clean = raw.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return clean || 'Answer';
}

/**
 * Print the answer alone, through the system print window, where "Save as
 * PDF" (or "Microsoft Print to PDF") makes the PDF. The print engine lays out
 * every script and font the screen can show, which a hand-written PDF would
 * not. The rest of the app is hidden while printing by the `#print-root`
 * rules in index.css.
 */
export function printAnswer(markdown: string, title: string) {
  const host = document.createElement('div');
  host.id = 'print-root';
  document.body.appendChild(host);
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <article>
        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
          {markdown}
        </ReactMarkdown>
      </article>
    )
  );
  // The print window offers the page title as the PDF's file name.
  const previous = document.title;
  document.title = title;
  const done = () => {
    window.removeEventListener('afterprint', done);
    root.unmount();
    host.remove();
    document.title = previous;
  };
  window.addEventListener('afterprint', done);
  window.print();
}

type Format = 'docx' | 'md' | 'pdf';

const OPTIONS: { format: Format; label: string; hint: string; icon: typeof FileText }[] = [
  { format: 'docx', label: 'Word document', hint: '.docx', icon: FileText },
  { format: 'md', label: 'Markdown', hint: '.md', icon: FileType },
  { format: 'pdf', label: 'PDF', hint: 'Print', icon: Printer },
];

/** "Save as" for one answer: Word by default, Markdown or PDF on request. */
export function SaveAnswerMenu({ markdown }: { markdown: string }) {
  const [saved, setSaved] = useState(false);

  const choose = async (format: Format) => {
    const title = suggestTitle(markdown);
    if (format === 'pdf') {
      printAnswer(markdown, title);
      return;
    }
    const path = await save({
      defaultPath: `${title}.${format}`,
      filters: [{ name: format === 'docx' ? 'Word document' : 'Markdown', extensions: [format] }],
    });
    if (!path) return;
    try {
      await invoke('save_answer', { markdown, title, format, path });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      toast.success('Answer saved', { description: path });
    } catch (e) {
      toast.error('Could not save the answer', { description: e instanceof Error ? e.message : String(e) });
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
      <DropdownMenuContent align="start" className="w-52">
        {OPTIONS.map((o) => (
          <DropdownMenuItem key={o.format} onSelect={() => choose(o.format)}>
            <o.icon />
            {o.label}
            <DropdownMenuShortcut>{o.hint}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}