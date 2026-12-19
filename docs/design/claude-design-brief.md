# Anukri: design brief for Claude Design

Date: 2026-12-17
Source of truth: `README.md` and `docs/specs/2026-11-23-local-harness-restructure.md`.

This brief says only **what** must be in the product: the information, the actions and the situations.
It does not say where things go or how they look.
Layout, structure and visual style are left to the design.
Use section 10 as the prompt to paste.

## 1. The core idea in one line

Anukri lets a team ask questions about long, confidential technical documents and write new documents from them, on a model they run themselves, and every answer shows exactly where it came from.

## 2. The idea behind the idea

A local model is weaker than a cloud model.
Anukri does not hide that.
It makes a weak model reliable by letting it look things up, and by showing the user what the model saw.
Tokens are free on your own server, so the app spends them on checking and retrying, not on guessing.

This gives the product three promises.
The user must be able to feel each one:

1. **Private.** Nothing leaves the computer except calls to the team's own model server. Web search is off unless the user turns it on.
2. **Grounded.** Every claim can be traced to a file, a page and a passage.
3. **Honest.** The user can find out how much the model can hold, what it was given, and what was left out.

## 3. Who uses it, and what they need

The first users are a small company team moving from Open WebUI to a local model.
They are engineers and technical writers, not AI hobbyists.

- They work with long documents: maintenance manuals, specifications, reports, often 50 pages or more.
- The documents are confidential and cannot go to a cloud service.
- Each person runs the desktop app. All copies talk to one shared model server.
- They spend hours at a time in the app.
- Their output is usually a Word document.

What they care about, in order:

1. Is the answer right?
2. Where does it say that?
3. Can I turn this into a document fast?
4. Is my data safe?

## 4. The jobs the product must support

Each job is a goal, not a sequence of screens.

1. **Gather my documents for a piece of work.** Group related documents, instructions and conversations together, so the work stays in one place.
2. **Ask about my documents.** Ask in plain words and get an answer drawn from the documents.
3. **Check an answer.** For any claim, see the exact passage it came from, with file and page, while still seeing the claim.
4. **Refine.** Ask follow-ups, get a new answer to the same question, compare answers, and try another direction without losing the first.
5. **Write a document.** Have the model draft a longer piece, and keep improving it.
6. **Take the result out.** Save an answer or a draft as Word, Markdown or PDF, with its sources listed.
7. **Teach it about me and the work.** Tell the model how to behave, facts about me, and where the work stands, and have that carried into later conversations.
8. **Find old work.** Find any past conversation or piece of work fast.

Jobs 3 and 6 are where trust and value are won.

## 5. Principles

1. **Proof must be effortless.** Checking a source must cost almost nothing, and must not lose the user's place.
2. **Built for long, focused work.** Nothing should compete with the text the user is reading.
3. **Never fail silently.** When something did not work, the user is told, in plain words, with a next step.
4. **Privacy must be visible.** The user should always know that work is local, and must always know when anything goes to the internet.
5. **Fully usable from the keyboard,** with fast ways to start a new conversation and to search.
6. **Detail on demand.** The answer comes first. How the model got there is available, but never in the way.
7. **Documents are the point.** They are not side attachments to a chat. Their state must always be clear.

## 6. What must exist

For each part: what the user must be able to **see**, and what they must be able to **do**.

### 6.1 Work areas (projects)

See:
- All work areas, with name, how many documents, and when last used.
- The conversations inside each one.
- A history of the work area's conversations over time.

Do:
- Create, rename and delete a work area.
- Give a work area its own instructions for the model.
- Start a conversation inside a work area. New conversations there know short summaries of earlier ones.
- Pin conversations they use often.
- Have quick conversations outside any work area.

### 6.2 Documents

Supported: PDF with a text layer, Word, Excel, text, Markdown, and images.

See:
- Every document's name, type, size and page count.
- Whether each document is being read, is ready to be asked about, or failed, and why it failed.
- How each document is given to the model (see "Do" below), explained in plain words.
- For a linked folder: which folder, when it was last checked, and what was new, changed or removed.

Do:
- Add documents to a work area, or to a single conversation.
- Link a whole folder. The files are read in place and never changed.
- Check a linked folder again for new and changed files.
- Unlink a folder. The app forgets what it read and leaves the files alone.
- Remove a document.
- Choose how each document is given to the model:
  - **Search**: only the parts that match each question are used. The default for long documents.
  - **Whole file**: the full text is used every time.
  - **Summary**: a short summary is used.
  - **Only when asked**: used only if the model goes looking for it.

### 6.3 Asking and answering

See:
- The answer as rich text: headings, lists, tables, code and maths.
- The answer as it is being written, live.
- Optionally, the model's reasoning.
- Optionally, each step the model took: what it searched for, which pages it read, what it found.
- Which model is answering.
- Whether web search is on for this conversation.

Do:
- Ask a question, and paste in long passages.
- Add documents or pictures to a question.
- Choose which model answers.
- Turn tools on or off for a conversation: web search, the model's ability to write to memory, and its ability to read files in a linked folder.
- Stop an answer midway. What was written so far is kept.
- Get a new answer to the same question, and move between the versions.
- Branch a conversation to try a different direction.
- Copy an answer.
- Rename and delete a conversation.

### 6.4 Sources

This is the most important part of the product.

See:
- Which claims in an answer are backed by a source, and which source.
- For each source: file name, page, section heading, and the passage text.
- The claim and its source at the same time.
- A clear warning when the model points to a source it was never given.

Do:
- Go from any claim to its passage in one step.
- Later (not built yet): open the original file at that page, with the cited sentence marked.

### 6.5 Long writing

See:
- A longer piece the model wrote, as its own document, separate from the conversation.
- Earlier versions of that piece.

Do:
- Keep working on the piece through the conversation.
- Move between versions.

### 6.6 Saving and exporting

Do:
- Save any answer or piece as Word (real headings, lists and tables), Markdown, or PDF.
- The saved file includes a "Sources" list for the sources it cites.

This is the team's main output, so it must be easy to find and fast.

### 6.7 Memory

Three notes the model reads in every conversation:

- **Persona**: how the model should behave.
- **User facts**: facts about the user. Shared by every conversation everywhere.
- **Task state**: where the work stands.

A work area has its own Persona and Task state. User facts are always shared.

See:
- The text of each note.
- How full each note is against its size limit.
- When the model changed a note.

Do:
- Read and edit each note.
- Restore the previous version of a note. When a note gets full, it is shortened automatically, so this undo matters.

### 6.8 Model memory budget

The model can only hold a fixed amount of text at once.

See:
- How full it is for this conversation.
- What it was given, by source: tool descriptions, persona, memory notes, work area instructions, documents, document passages, earlier conversations, and this conversation.
- What was left out, and why.
- How much room is left.
- A warning when it is nearly full.

### 6.9 Personas

See:
- All personas, with a picture, name, voice and rules.

Do:
- Create, edit and delete a persona.
- Start a conversation with a persona.
- Change a persona's picture (16 abstract pictures exist).

### 6.10 Knowledge map

See:
- A map of the ideas from conversations and how they connect, per work area and across all of them.

This is secondary. It must not pull attention from documents and answers.

### 6.11 Search

Do:
- Find any conversation or work area by title or by what was said in it.

### 6.12 Model server and models

See:
- The address of the model server, and whether it can be reached.
- The installed models, and which is the default.

Do:
- Change the server address.
- Choose the default model.
- Set how much text the model may hold at once (from 4K to 256K).

### 6.13 Privacy

See:
- What stays on the computer: conversations, documents, settings.
- What can leave: only web search words, only when web search is on.
- That there is no tracking.

### 6.14 Preferences

Do:
- Choose light, dark, or follow the system.
- Choose an accent colour.

## 7. Situations the design must handle

Each one needs a clear, kind message and a next step.

| Situation | What the user must know |
|---|---|
| First use, nothing created yet | What the product is for, and how to start |
| Model server cannot be reached | Which address was tried, and where to fix it |
| No chat model installed | What to install |
| Documents are still loading after start | To wait a moment and ask again. Never an answer that quietly ignores the documents |
| A document is being read | That it is not ready yet, and how far along it is |
| A scanned PDF (pictures of text) | That it cannot be read yet |
| A broken file | What went wrong, in one plain sentence |
| Web search is on | That it is on, all the time it is on |
| A long answer is being written | That work is happening, what step it is on, and how to stop |
| An answer was stopped | That it was stopped, and that the partial text is kept |
| A memory note got full | That it was shortened, and how to undo that |
| The model cited a source it never had | That this claim cannot be trusted |
| The model's memory is nearly full | What will be left out |
| The shared server is busy | That it is waiting, not frozen |

## 8. Needs that the current app does not meet well

These come from looking at the current app. They are needs, not solutions.

1. The user cannot read a source and the claim it supports at the same time.
2. The user cannot go from a source to the original file at that page.
3. Long conversation titles cannot be read in full.
4. The four ways a document is given to the model are not explained.
5. A new user does not understand the model memory figure.
6. Saving as Word is hard to notice, even though it is the main output.
7. The user cannot tell when a document has finished reading and is ready.

## 9. Later, and out of scope

Later (planned, not built, design only as a second pass):

- Watch a long task step by step, see the result of each check, and approve or discard the changes.
- Approve or refuse when the model wants to change a file or run a command.
- See and edit the plan the app keeps for a long task.

Out of scope, do not design: multi-user accounts, a web or hosted version, model leaderboards, video or YouTube input.

## 10. Prompt to paste into Claude Design

```
Design the desktop app Anukri: a local, private AI workspace for reading and writing technical documents.

I am giving you only what the product must contain: the information, the actions and the situations. Decide the layout, the structure and the visual style yourself, from the needs below.

CORE IDEA
A team asks questions about long, confidential documents (manuals, specifications, reports, often 50+ pages) on a model they run on their own server. Every answer shows exactly which file and page it came from. Then they turn answers into Word documents.

THREE PROMISES THE USER MUST FEEL
1. Private: nothing leaves the computer except calls to the team's own model server. Web search is off unless turned on.
2. Grounded: every claim can be traced to a file, page and passage.
3. Honest: the user can see what the model was given, what was left out, and how full it is.

USERS
Engineers and technical writers at a company. They spend hours in the app. They care, in order: is it right, where does it say that, can I make a document fast, is my data safe.

JOBS
1. Gather documents, instructions and conversations for a piece of work in one place.
2. Ask about the documents in plain words.
3. Check any claim against its exact passage, file and page, while still seeing the claim.
4. Refine: follow up, get a new answer, compare versions, branch to another direction.
5. Have the model draft a longer document and keep improving it, with versions.
6. Save an answer or draft as Word, Markdown or PDF, with a Sources list.
7. Tell the model how to behave, facts about me and where the work stands, carried into later conversations.
8. Find any past work fast.
Jobs 3 and 6 matter most.

PRINCIPLES
Proof must be effortless. Built for long, focused work. Never fail silently. Privacy must be visible. Fully usable from the keyboard. Detail on demand: the answer first, how the model got there available but never in the way. Documents are the point, not side attachments.

WHAT MUST EXIST
- Work areas: create, rename, delete; own instructions; their conversations and a history over time; pinned conversations; quick conversations outside any work area.
- Documents (PDF with text, Word, Excel, text, Markdown, images): add to a work area or a conversation; link a folder read in place, re-check it, unlink it; per document see name, type, size, pages, and reading / ready / failed with the reason; choose how each is given to the model (Search, Whole file, Summary, Only when asked) with plain explanations.
- Asking: rich answers (headings, lists, tables, code, maths) written live; optional reasoning and optional steps (what was searched, which pages read); which model answers; stop midway and keep the text; new answer and move between versions; branch; copy; add documents or pictures; turn tools on or off (web search, write to memory, read files in a linked folder).
- Sources: which claims are backed and by what; file, page, section and passage; claim and source visible together; a clear warning when the model cites a source it was never given.
- Saving: Word with real headings, lists and tables, Markdown, PDF, each with a Sources list. Easy to find, because it is the main output.
- Memory: three notes (Persona, User facts, Task state), each with its fill level against a size limit, editable, with restore of the previous version because full notes are shortened automatically. User facts are shared everywhere; a work area has its own Persona and Task state.
- Model memory budget: how full it is, what went in by source, what was left out and why, room left, a warning when nearly full.
- Personas: picture, name, voice, rules; create, edit, delete, start a conversation with one.
- Knowledge map of ideas across conversations. Secondary.
- Search across all conversations and work areas.
- Model server: address and whether it is reachable, installed models, default model, how much text the model may hold.
- Privacy: what stays local, what can leave and when, no tracking.
- Preferences: light, dark or system theme; accent colour.

SITUATIONS TO HANDLE (each with a plain message and a next step)
First use; server unreachable; no model installed; documents still loading after start; a document being read; a scanned PDF that cannot be read yet; a broken file; web search on; a long answer in progress; an answer stopped; a memory note shortened; a source the model never had; model memory nearly full; shared server busy.

NEEDS THE CURRENT APP MISSES
Reading a claim and its source together. Going from a source to the original page. Reading long titles. Understanding the four document modes. Understanding the memory figure. Noticing Save as Word. Knowing when a document is ready.

OUT OF SCOPE
Multi-user accounts, web or hosted version, model leaderboards, video or YouTube input.
```
