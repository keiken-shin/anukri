import { isRecording } from './documents.ts';

export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** How the panel shows a file. */
export type Shape = 'pages' | 'table' | 'words' | 'code' | 'markdown' | 'sound';
export function shapeOf(name: string): Shape {
  if (isRecording(name)) return 'sound';
  const ext = extOf(name);
  if (ext === 'pdf') return 'pages';
  if (['xlsx', 'xls', 'xlsm', 'ods', 'csv'].includes(ext)) return 'table';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  return ext === 'docx' || ext === 'txt' ? 'words' : 'code';
}

const KIND: Record<string, string> = { pdf: 'PDF', csv: 'CSV', docx: 'Word', xlsx: 'Excel', xls: 'Excel', xlsm: 'Excel', md: 'Markdown', markdown: 'Markdown', txt: 'Text' };
/** "PDF", "Word", "PY file", "Video": the kind of a file. */
export function kindOfFile(name: string): string {
  const ext = extOf(name);
  if (isRecording(name)) return ['mp3', 'm4a', 'wav', 'wma', 'aac', 'flac'].includes(ext) ? 'Recording' : 'Video';
  return KIND[ext] ?? `${ext.toUpperCase()} file`.trim();
}

/** The stored text again as its pages (`pages_of` in core/docs.rs). */
export function pagesOf(text: string): { n: number; text: string }[] {
  if (!text.startsWith('[page ')) return [{ n: 0, text }];
  return ('\n\n' + text)
    .split('\n\n[page ')
    .slice(1)
    .flatMap((part) => {
      const at = part.indexOf(']\n');
      return at < 0 ? [] : [{ n: Number(part.slice(0, at)), text: part.slice(at + 2) }];
    });
}

/** A sheet as Anukri read it: its name, and its rows as cells. */
export function sheetOf(text: string): { name: string; rows: string[][] } {
  const lines = text.split('\n').filter((l) => l.trim());
  const name = lines[0]?.match(/^## Sheet: (.*)/)?.[1];
  return { name: name ?? '', rows: (name === undefined ? lines : lines.slice(1)).map((l) => l.split(' | ')) };
}

/** Rows of a CSV file. A cell in quotes may hold commas, quotes and new lines. */
export function csvRows(text: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const comma = [';', '\t', ','].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a), ',');
  const rows: string[][] = [['']];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const row = rows[rows.length - 1];
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') row[row.length - 1] += text[i++];
      else quoted = false;
    } else if (c === '"' && row[row.length - 1] === '') quoted = true;
    else if (c === comma) row.push('');
    else if (c === '\n') rows.push(['']);
    else if (c !== '\r') row[row.length - 1] += c;
  }
  return rows.filter((r) => r.some((cell) => cell.trim()));
}

/** Seconds and words of one line of a recording: "[1:07] The valve". */
export function saidLine(line: string): { at: number; text: string } | null {
  const m = line.match(/^\[(?:(\d+):)?(\d+):(\d\d)\] ?(.*)$/);
  return m && { at: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: m[4] };
}

/** "1:07", or "1:02:07" from an hour on (`clock` in core/voice.rs). */
export function clock(secs: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
