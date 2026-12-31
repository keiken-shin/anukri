/**
 * What a tool call did, in words a person reads. The model keeps the real
 * names; nobody else should have to learn them (T9.41).
 */
type Args = Record<string, unknown>;

interface Words {
  doing: string;
  did: string;
  /** What it was done to, or looked for. */
  what?: (a: Args) => string;
  /** `did` when nothing follows it, where it does not stand alone. */
  alone?: string;
  /** All of it, when it was done more than once. Else "... 4 times". */
  many?: (n: number) => string;
}

const quoted = (v: unknown) => (v ? `for "${v}"` : '');

const WORDS: Record<string, Words> = {
  web_search: { doing: 'Searching the web', did: 'Searched the web', what: (a) => quoted(a.query) },
  read_link: { doing: 'Reading a page', did: 'Read', what: (a) => String(a.url ?? 'a page'), alone: 'Read a page', many: (n) => `Read ${n} web pages` },
  list_dir: { doing: 'Looking through a folder', did: 'Looked in', what: (a) => folder(a.path), alone: 'Looked in a folder', many: (n) => `Looked in folders ${n} times` },
  read_file: { doing: 'Reading a file', did: 'Read', what: (a) => String(a.path ?? 'a file'), alone: 'Read a file', many: (n) => `Read ${n} files` },
  glob_files: { doing: 'Looking for files', did: 'Looked for files', what: (a) => (a.pattern ? `named ${a.pattern}` : '') },
  grep_files: { doing: 'Searching the files', did: 'Searched the files', what: (a) => quoted(a.query) },
  edit_file: { doing: 'Changing a file', did: 'Changed', what: (a) => String(a.path ?? 'a file'), alone: 'Changed a file', many: (n) => `Changed files ${n} times` },
  write_file: { doing: 'Writing a file', did: 'Wrote', what: (a) => String(a.path ?? 'a file'), alone: 'Wrote a file', many: (n) => `Wrote ${n} files` },
  run_command: { doing: 'Running a command', did: 'Ran', what: (a) => String(a.command ?? 'a command'), alone: 'Ran a command', many: (n) => `Ran ${n} commands` },
  search_documents: { doing: 'Searching the documents', did: 'Searched the documents', what: (a) => quoted(a.query) },
  read_document: { doing: 'Reading a document', did: 'Read', what: (a) => String(a.file ?? 'a document'), alone: 'Read a document', many: (n) => `Read documents ${n} times` },
  find_in_documents: { doing: 'Searching the documents', did: 'Searched the documents', what: (a) => (a.text ? `for the words "${a.text}"` : '') },
  write_draft: { doing: 'Writing a draft', did: 'Wrote the draft', what: (a) => (a.title ? `"${a.title}"` : ''), alone: 'Wrote a draft', many: (n) => `Wrote drafts ${n} times` },
  edit_draft: { doing: 'Changing the draft', did: 'Changed the draft' },
  memory_append: { doing: 'Making a note', did: 'Made a note', many: (n) => `Made ${n} notes` },
  memory_replace: { doing: 'Changing a note', did: 'Changed a note', many: (n) => `Changed notes ${n} times` },
  set_tasks: { doing: 'Updating the plan', did: 'Updated the plan' },
  read_work_notes: { doing: 'Reading the work notes', did: 'Read the work notes', what: (a) => (a.chat ? `of "${a.chat}"` : '') },
};

function folder(path: unknown): string {
  return !path || path === '.' ? 'the workspace folder' : String(path);
}

const plain = (name: string) => name.replace(/_/g, ' ');

export function toolDoing(name: string | null): string {
  return (name && WORDS[name]?.doing) || `Using ${plain(name || 'a tool')}`;
}

/** What it did, and to what. `args` as the model sent them: an object, or the
 *  same thing as JSON text. `times`: how often, when one line stands for all. */
export function toolWords(name: string, args?: unknown, times = 1): { did: string; what: string } {
  let a: unknown = args;
  if (typeof a === 'string') {
    try {
      a = JSON.parse(a);
    } catch {
      a = null;
    }
  }
  const w = WORDS[name];
  if (times > 1) return { did: w?.many?.(times) ?? `${w?.did ?? `Used ${plain(name || 'a tool')}`} ${times} times`, what: '' };
  if (!w) return { did: `Used ${plain(name || 'a tool')}`, what: '' };
  if (!a || typeof a !== 'object') return { did: w.alone ?? w.did, what: '' };
  return { did: w.did, what: w.what?.(a as Args) ?? '' };
}

export function toolDid(name: string, args?: unknown): string {
  const { did, what } = toolWords(name, args);
  const text = what ? `${did} ${what}` : did;
  return text.length > 90 ? `${text.slice(0, 90).trimEnd()}...` : text;
}

/** All of it in one line: "Searched the documents, wrote a draft". `pages`: how
 *  many pages of documents were read. */
export function whatWasDone(names: string[], pages = 0): string {
  const all = [...new Set(names.map((n) => (n === 'read_document' && pages > 0 ? `Read ${pages} ${pages === 1 ? 'page' : 'pages'}` : toolWords(n).did)))];
  if (all.length === 0) return 'Thought it through';
  const shown = all.slice(0, 3).map((t, i) => (i === 0 ? t : t[0].toLowerCase() + t.slice(1)));
  return shown.join(', ') + (all.length > 3 ? ' and more' : '');
}
