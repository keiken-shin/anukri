import { useId, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { Check, Download } from 'lucide-react';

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

const OPTIONS: { format: Format; label: string; hint: string }[] = [
  { format: 'docx', label: 'Word document', hint: '.docx' },
  { format: 'md', label: 'Markdown', hint: '.md' },
  { format: 'pdf', label: 'PDF', hint: 'print' },
];

/** "Save as" for one answer: Word by default, Markdown or PDF on request. */
export function SaveAnswerMenu({ markdown }: { markdown: string }) {
  const menuId = useId();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (format: Format) => {
    document.getElementById(menuId)?.hidePopover();
    setError(null);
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <button
        type="button"
        popoverTarget={menuId}
        className="flex items-center justify-center p-1.5 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded transition-colors"
        aria-label="Save answer as a file"
        title="Save as Word, Markdown or PDF"
      >
        {saved ? <Check className="h-4 w-4" /> : <Download className="h-4 w-4" />}
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-600">
          {error}
        </span>
      )}
      <div
        id={menuId}
        popover="auto"
        role="menu"
        className="w-52 rounded-lg border border-zinc-200 bg-white p-1 text-sm shadow-lg
          [position-area:block-end_span-inline-end] [position-try-fallbacks:flip-block]
          supports-[position-area:block-end]:[inset:auto]
          supports-[position-area:block-end]:m-0
          supports-[position-area:block-end]:mt-1"
      >
        {OPTIONS.map((o) => (
          <button
            key={o.format}
            type="button"
            role="menuitem"
            onClick={() => choose(o.format)}
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-zinc-700 hover:bg-zinc-100 focus-visible:bg-zinc-100 outline-none"
          >
            <span>{o.label}</span>
            <span className="text-xs text-zinc-400">{o.hint}</span>
          </button>
        ))}
      </div>
    </>
  );
}
