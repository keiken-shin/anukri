# Drafts: one shared home for documents and code (T7.10)

Status: approved by the person 2026-12-21, after a revision the same day that added the library.
Plan task: T7.10 `DraftWithVersions` in `docs/specs/2026-11-23-local-harness-restructure.md`.

## 1. What a draft is, and why

A draft is a longer thing the model makes for the person, that they keep and improve over time.
Examples: a pump restart procedure, a report, an email, an HTML page, a script.
A chat answer is a reply that the chat moves past.
A draft is the thing the person wants at the end: a file they save, send or run.

Every change the model makes to a draft is saved as a new version.
Old versions are never lost.
The person can see what changed between versions, and go back to an older one.

Need 6.5 of `docs/design/claude-design-brief.md` asks for this ("a longer piece the model wrote, as its own document, separate from the conversation", "earlier versions of that piece").

Today the app has two half-versions of this, built separately:

- **File cards** (`create_file` tool, `FileCard.tsx`): documents with no versions, and no way to change one after it is made.
- **Artifact panel** (`canvasStore.ts`, `CanvasPanel.tsx`, `ArtifactBlock` in `MessageBubbles.tsx`): code found by guessing at fenced blocks in the answer text. Its "versions" live in memory and are gone when the chat closes. It has the old look, and it pushed the app off screen (T9.26).

The person asked for **one shared piece of code** that handles documents and code now, and can take other kinds later, with no repeated code.

## 2. Goals

- One store, one set of model tools, one panel, for every kind of draft.
- What differs per kind lives in one small table of kinds, and nowhere else.
- Every version is kept in the database, with the time, who made it, and one line on what changed.
- "Show what changed" between a version and the one before it.
- "Go back to this one", which makes a new version and never deletes history.
- Save: a document as Word, PDF or Markdown, with its Sources list; code as its own file.
- The draft opens beside the chat, and the person asks for changes in the normal chat box.
- A **Drafts library**: one page with every draft from every chat, reached from the sidebar, so a draft can be found and used apart from the chat that made it.
- A draft can be **added to another chat**, and that chat can make new versions of it.
- **Deleting a chat keeps its drafts** in the library. Decided by the person 2026-12-21: the draft is the result they wanted, and cleaning up old chats must not lose it.

## 3. Non-goals for this task (each is filed in the plan, see section 9)

- Editing a draft by hand in the panel.
- Clicking one section to aim the next request at it (the prototype's section chip).
- Drafts in Search.
- A drafts list on the project page (the library's project filter covers the need for now).
- Turning old file cards and old artifact cards into drafts.

## 4. Anti-goals (would make it a failure even if it works)

- A second chat box. The person wants no repeated code; the chat box is the one place to ask.
- A plugin system. Two kinds need a plain table, not a framework.
- Losing a version. A version, once written, is never changed or deleted by the model.
- A layout that grows wider than the window (the T9.26 fault).

## 5. Approaches considered

1. **Drafts in the database. Picked by the person 2026-12-21.**
   Two new tables, and model tools that write to them.
   Versions are safe, going back is a new version, and hand editing or search can be added later on the same data.
2. **Read drafts back out of the chat messages**, as the app does today.
   No new tables, but versions stay fragile, going back is awkward, and hand editing is impossible.
3. **Drafts as files in the project folder.**
   A chat with no project folder would get no drafts.

Layout, decided by the person 2026-12-21: **beside the chat**, not as its own page.
Reason: the normal chat box stays the one place to ask, and the talk and the draft are seen together.
Name, decided by the person 2026-12-21: **Draft**.
Library, asked for by the person 2026-12-21, after the first version of this design, with other agent apps' artifact and library pages as the inspiration: drafts must be reachable apart from the chat, and usable in other chats.

## 6. Design

### 6.1 Data (migration `017_drafts.sql`)

```sql
CREATE TABLE drafts (
    id          TEXT PRIMARY KEY,
    -- The chat that made it, and its project. Both are kept as history only:
    -- deleting the chat or the project keeps the draft (SET NULL).
    origin_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
    kind        TEXT NOT NULL,          -- 'document' | 'code'
    title       TEXT NOT NULL,
    language    TEXT,                   -- code only: 'html', 'python', ...
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE draft_versions (
    id          TEXT PRIMARY KEY,
    draft_id    TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    n           INTEGER NOT NULL,       -- 1, 2, 3 ... per draft
    content     TEXT NOT NULL,
    change      TEXT NOT NULL,          -- one line: what this version changed
    made_by     TEXT NOT NULL,          -- 'model' | 'you'
    session_id  TEXT REFERENCES sessions(id) ON DELETE SET NULL,  -- the chat that wrote this version
    message_id  TEXT,                   -- the answer whose run wrote it, if any
    sources     TEXT,                   -- JSON: the sources the run had, for the saved Sources list
    created_at  TEXT NOT NULL,
    UNIQUE (draft_id, n)
);

-- Which chats a draft is linked to: the chat that made it, and every chat it
-- was added to. Deleting a chat removes only its links.
CREATE TABLE draft_links (
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    draft_id    TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (session_id, draft_id)
);
```

A draft does not belong to one chat.
It remembers the chat that made it, and it is linked to every chat that uses it.
**Deleting a chat keeps its drafts**; only the links go.
A draft is deleted only by the person, in the library, after a confirm.
Forking a chat gives the fork the same links: both chats work on the same drafts, and each version records which chat wrote it.

### 6.2 The table of kinds (the only per-kind code)

One TypeScript record, `src/components/drafts/kinds.ts`, and its Rust twin for validation:

| | document | code |
|---|---|---|
| Body | Markdown in Source Serif 4, on `--paper` | monospace code view; **Preview** button when language is `html` |
| "Show what changed" compares | words | lines |
| Save as | Word, PDF, Markdown (with Sources list) | one file, extension from the language |
| Icon | document | code |

Adding a kind later means adding one entry to each table.
Nothing else branches on kind.

### 6.3 Model tools (Rust, `src-tauri/src/core/tools/drafts.rs`)

Always offered, like `create_file` is today.

- `write_draft { title, kind, language?, content, change, draft_id? }`
  Without `draft_id`: makes a new draft, version 1, records this chat and its project as where it came from, and links it to this chat.
  With `draft_id`: a new version holding the whole new content.
- `edit_draft { draft_id, edits: [{ old, new }], change }`
  Exact text replacement, the same rule as `edit_file`, making one new version.
  The Phase 0 gate showed a 27B model gets exact-match replacement right reliably, and it costs far fewer tokens than rewriting a long draft.
  If any `old` text is not found exactly once, nothing is written and the error says which one.

Both return `{ draft_id, version }`.
The tool descriptions tell the model not to repeat the draft in its reply, only to say in one or two sentences what it did.

`create_file` is removed.
Its job is now `write_draft` with kind `document`.
The **Canvas** switch in the chat's action menu and `CANVAS_SYSTEM_PROMPT` are removed; code is a `write_draft` with kind `code`.

### 6.4 What the model sees (context assembler)

A new section, `Kind::Drafts`, placed right after the task list:

- A short list of the drafts linked to this chat: id, title, kind, latest version number.
- The **full latest text of the active draft**, so the model can edit it with exact text.

The active draft is the one open in the panel; if none is open, the linked draft written to most recently.
The draft tools refuse a `draft_id` that is not linked to the chat, so the model cannot change a draft the person did not bring in.
The UI sends the open draft's id with each run.
If the active draft does not fit in the room left, the list is still shown, and the section says the text was too long to include; `edit_draft` will then fail plainly rather than guess.

### 6.5 The panel (beside the chat)

`src/components/drafts/DraftPanel.tsx`, in the same slot as the proof panel and the graph panel in `AppShell.tsx`.
`uiStore` keeps **one sheet beside the page at a time**: opening a draft closes the proof or graph panel, and the other way round.
It is wider than the proof panel (about half the page), never pushes the page past the window, and has a button that lets it fill the page for reading.

From top to bottom:

```
| Station 4 restart procedure            [Save as Word ▾] [⤢] [×] |
| Document · Version 4 of 4 ▾        [ ] Show what changed       |
|----------------------------------------------------------------|
|  1  Purpose                                                    |
|     This procedure returns pump P-401 to service ...           |
|  2  Restart steps ...                                          |
```

- **Version menu** ("Version 4 of 4 ▾"): every version, newest first, with its time, who made it, and its one line of change. Picking one shows it. On an older one, a **Go back to this one** button makes a new version with that content, `made_by: you`, change "Went back to version 2".
- **Show what changed**: marks text added since the version before in green and removed text in red, by word for documents and by line for code.
- **Save**: the same split button as the chat header (T7.8), with the formats from the table of kinds. A document's saved file ends with its Sources list.
- Esc closes the panel, as with the proof panel.

### 6.6 In the chat

- Each answer that wrote a draft shows a **draft card** for each version it wrote: title, kind, "Version 2", and the change line. Clicking it opens the panel at that version. This replaces both the file card and the artifact card for new answers.
- While a run writes a draft, the panel opens on it by itself, as the artifact panel did.
- A fenced code block in an answer is now always shown as a plain code block. No more guessing that a long `html` block is an artifact.

### 6.7 The Drafts library

A **Drafts** item in the sidebar, next to Memories and Knowledge Graph, opens `/drafts`.

```
| Drafts                                   [Search titles...] |
| All projects ▾   All kinds ▾                                |
|-------------------------------------------------------------|
| [doc]  Station 4 restart procedure   v4   10:26  Station 4  |
|        from "Restart after seal change"                     |
| [code] Bouncing balls (html)         v2   Mon    -          |
|        from "Create an interactive bouncing..."             |
```

- Every draft, newest change first, with its kind icon, title, latest version, time of the last change, project, and the chat that made it ("from a deleted chat" when that chat is gone).
- Filters: project and kind. A title search box. Full-text search stays a follow-up (section 9).
- Clicking a draft opens the **same `DraftPanel`** beside the list, in the same slot. No second viewer.
- Each row has a menu: **Open the chat** (the one that made it, if it still exists), **Use in a new chat**, **Delete** (confirm: "the draft and all its versions are deleted; you cannot undo this").
- An empty library says what a draft is and how one is made, in one or two lines.

### 6.8 Using a draft in another chat

- The chat box's **+** menu gets **Add a draft**. It opens a searchable list of the library.
- Picking one links it to this chat and opens it in the panel, so it is the active draft for the next message.
- "Use in a new chat" in the library does the same in a fresh chat.
- From then on the model can write new versions of it from this chat. The version's `session_id` says where it was written.

### 6.9 Old chats

Old answers keep what they had: their file cards still render from the saved `create_file` calls, read-only, as today.
Old artifact fences become plain code blocks, which can still be copied.
Nothing is converted.
`canvasStore.ts`, `CanvasPanel.tsx` and `ArtifactBlock` are deleted.
`core/canvas.rs` stays: the HTML preview of a code draft uses it.

## 7. Constraints

- The context window is 32768 tokens and the tool definitions are paid for first. Two draft tools replace one removed tool (`create_file`).
- A function holding `db.conn.lock()` must drop it before calling another that locks (the Phase 5 deadlock).
- `fork_session` has a test holding its copied-column list against the real tables; drafts must be added to it.
- Comparing versions needs a word and line diff. The `diff` npm package (jsdiff) is added for it: a correct diff is not a few lines, and the app has no diff code today.

## 8. Left to the builder

Found while checking this design against the code, so the builder does not have to look:

- "Always offered" today means `run.rs` (near line 1105) pushes `create::NAME` into `tool_names`, and the tool switch list (near line 1315) skips it. The two draft tools take its place in both.
- The run's sources are in `ctx.sources` while the tools run. The draft tools are given `ctx.sources.to_json()` when they are called, and store it on the version.
- `message_id` on a version is the assistant message that holds the tool call.

Open, the builder's call:

- Size limits for a draft and for one edit, and their error words.
- Exact panel widths and the fill-the-page behaviour, as long as the T9.26 rule holds.
- The code view's details (line numbers or not).
- How the panel learns a draft changed during a run (the task list reloads on a key from the run; the same pattern is fine).

## 9. Follow-ups to file in the plan when this ships

- Edit a draft by hand.
- Click a section to aim the next request at it.
- Drafts in Search.
- A drafts list on the project page.
- Optional: convert old file cards into drafts.

## 10. Done means

- A document and an HTML page can each be made, changed twice, compared, sent back to version 1, and saved, in the running app with the real model.
- Both survive closing and reopening the app, and both come along when the chat is forked.
- Both show in the library; one is added to a second chat and gets a new version there; the first chat is deleted and the draft is still in the library with all its versions.
- `cargo test`, clippy, tsc and the build are clean, with new tests for the tools, the store, the links, deleting a chat, the fork, and the context section.
- Light and dark both looked at.
