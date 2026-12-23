/**
 * What a tool call did, in words a person reads. The model keeps the real
 * names; nobody else should have to learn them (T9.41).
 */
type Args = Record<string, unknown>;

const WORDS: Record<string, { doing: string; did: (a: Args) => string }> = {
  web_search: { doing: 'Searching the web', did: (a) => `Searched the web for "${a.query ?? ''}"` },
  read_link: { doing: 'Reading a page', did: (a) => `Read ${a.url ?? 'a page'}` },
  list_dir: { doing: 'Looking through a folder', did: (a) => `Looked in ${folder(a.path)}` },
  read_file: { doing: 'Reading a file', did: (a) => `Read ${a.path ?? 'a file'}` },
  glob_files: { doing: 'Looking for files', did: (a) => `Looked for files named ${a.pattern ?? ''}` },
  grep_files: { doing: 'Searching the files', did: (a) => `Searched the files for "${a.query ?? ''}"` },
  edit_file: { doing: 'Changing a file', did: (a) => `Changed ${a.path ?? 'a file'}` },
  write_file: { doing: 'Writing a file', did: (a) => `Wrote ${a.path ?? 'a file'}` },
  run_command: { doing: 'Running a command', did: (a) => `Ran ${a.command ?? 'a command'}` },
  search_documents: { doing: 'Searching the documents', did: (a) => `Searched the documents for "${a.query ?? ''}"` },
  read_document: { doing: 'Reading a document', did: (a) => `Read ${a.file ?? 'a document'}` },
  find_in_documents: { doing: 'Searching the documents', did: (a) => `Looked for "${a.text ?? ''}" in the documents` },
  write_draft: { doing: 'Writing a draft', did: (a) => `Wrote the draft${a.title ? ` "${a.title}"` : ''}` },
  edit_draft: { doing: 'Changing the draft', did: () => 'Changed the draft' },
  memory_append: { doing: 'Making a note', did: () => 'Added a note to memory' },
  memory_replace: { doing: 'Changing a note', did: () => 'Changed a note in memory' },
  set_tasks: { doing: 'Updating the plan', did: () => 'Updated the plan' },
};

function folder(path: unknown): string {
  return !path || path === '.' ? 'the workspace folder' : String(path);
}

const plain = (name: string) => name.replace(/_/g, ' ');

export function toolDoing(name: string | null): string {
  return (name && WORDS[name]?.doing) || `Using ${plain(name ?? 'a tool')}`;
}

/** `args` as the model sent them: an object, or the same thing as JSON text. */
export function toolDid(name: string, args?: unknown): string {
  let a: unknown = args;
  if (typeof a === 'string') {
    try {
      a = JSON.parse(a);
    } catch {
      a = {};
    }
  }
  const text = WORDS[name]?.did((a as Args) ?? {}) ?? `Used ${plain(name)}`;
  return text.length > 90 ? `${text.slice(0, 90).trimEnd()}...` : text;
}
