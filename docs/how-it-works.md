# How Anukri works

For people who change the code.
The numbers P1 to P4 and D1 to D7 also stand in code comments.

## The idea

A local model is weaker than a cloud model, but its tokens are free.
Anukri spends them on looking things up and on checking, so that a small model becomes reliable.
It makes three promises:

1. **Grounded.** A claim with a source number can be traced to a file, a page and a passage, and its numbers and quotations are looked up there.
2. **Honest.** The person can see what was not found, what was not checked, what the model was given, and what was left out.
3. **Private.** Nothing of the person leaves the computer, except calls to a model server that they set somewhere else. The web is off until someone turns it on in a chat.

A program of its own runs the models: Anukri's own engine, Ollama, or another model server. Anukri does not drive cloud agents.

## Four principles

- **P1. The room in the prompt is scarce.** One module decides what goes in, and it reports what it left out.
- **P2. Tokens are free.** Spend them on tools and on checks.
- **P3. Constrain the output.** Tool calls and structured answers are held to a JSON schema. This makes them fast and readable for the code. It does not make them true.
- **P4. The app holds the plan.** The task list is in the database, not in the model's head, and the model sees it at every step.

What makes answers right is looking things up.
In our test, one read-only tool took a task from 0 of 5 to 5 of 5, and a schema with retries took it nowhere ([model tests](model-tests.md)).

## The parts

The screen is React (`src/`). Everything else is Rust in the same program (`src-tauri/src/`), and one SQLite file holds the data.

| Part | Files in `src-tauri/src/core` |
|---|---|
| The loop: one question becomes many model calls and tool calls. It goes on when the page changes. | `run.rs`, `events.rs`, `ledger.rs` |
| The prompt builder | `context.rs`, `calibration.rs`, `recap.rs` |
| Long work: making room, the work notes, and seeing that a model is stuck | `room.rs`, `work.rs`, `stuck.rs`, `tools/work.rs` |
| Tools the model can use | `tools/` |
| Documents: reading, search, sources | `docs.rs`, `cite.rs`, `proofread.rs`, `docx.rs` |
| Notes and the graph | `blocks.rs`, `learn.rs`, `graph.rs` |
| Changes to a person's files | `permission.rs`, `approval.rs`, `worktree.rs`, `exec.rs`, `checks.rs`, `map.rs` |
| Drafts, and the preview of model-written pages | `drafts.rs`, `canvas.rs` |
| Diagrams | `diagram.rs`, and on the screen `services/diagram.ts` and `services/diagramText.ts` |
| How an attached file looks: its pages, or one picture of a video | `looks.rs`, and on the screen `components/files/`, `services/files.ts` and `services/fileText.ts` |
| Sound, voice and dictation | `sound.rs`, `voice.rs`, `dictate.rs` |
| Model providers: Ollama, LM Studio, llama.cpp and others | `provider/` |
| Anukri's own engine: get it, start it, stop it, remove it | `engine.rs`, and `fetch.rs` for the downloads |
| Updates of Anukri itself | on the screen `stores/updateStore.ts`, with Tauri's updater |
| What a person sees when the app cannot start, and the start log | `start.rs` |
| Delete all chats, files, drafts or notes, or everything | `clear.rs` |
| Small jobs for a model, and getting a model | `jobs.rs`, `models.rs` |

## Rules that hold

**Model providers.** Everything that can run a model goes through `provider/`.
`Server` is what they share: the address, the key, sending a question and reading the answer.
`Provider` is a trait with what can differ. Its defaults are the OpenAI format, so a new provider says only what it does in another way.
To add one, implement the trait in its own file and put it in the list `ALL`.
Nothing outside the folder asks which provider it is, only what it can do. The screen gets the same facts from `server_look`, and has no provider code of its own.

**Anukri's own engine.** It is llama.cpp, unchanged, as a program beside Anukri at `http://127.0.0.1:47873`. One of it serves the chat models and the search model.
To the rest of the code it is one more provider. `Server` calls `engine::ensure` for this address, so the engine starts when it is needed and comes back after a fault.
It listens to this computer only, and it wants a key that Anukri makes, so no web page in a browser can ask it.
It is in a Windows job, so it ends with Anukri, also when Anukri crashes. After ten quiet minutes it gives the memory back until the next question.
At the end of the setup it answers two questions for real. On a computer without a strong graphics card, both ways are measured, with the graphics chip and without it, and the faster one stays.
The program and the models have fixed addresses and checksums in `engine.rs`. To move to a new version, change `BUILD` and `PROGRAM`, and run the document questions again.
llama.cpp and Whisper need three files of Microsoft's C++ that a new Windows may not have. `build.rs` takes them from Visual Studio, and they are put beside each program.

**The prompt.** The window is 32,768 tokens, and a quarter of it is kept for the answer.
A section goes in whole, or it stays out and is named. Only the conversation is shortened, one whole message at a time, and the start of it is then given as a summary.
The order of the sections is the order of `Kind` in `context.rs`.

**Long work.** One question can need hundreds of pages, and a run has no real limit of steps (2,000 is only for a fault).
Before each model call the loop looks at the room. When the conversation takes more than 70% of it, the older steps go, and what they say is written down first.
`room.rs` gives the pages to the same model one page at a time, whole, and asks for notes. The notes are saved, and only then the steps leave the prompt. They stay in the chat for the person.
The app puts the document and the page in front of each note. It knows them from the source number, and a model that does not see them guesses.
It also mends a source number that is clearly of another page, and takes out a name such as R-01 that does not stand on the page.
When a model copies the page and does not take notes, Anukri keeps one of its lines and adds the two sentences that are least like the others on the page.
The notes may take up to half of the prompt. When not all fit, those go in that say what few others say, and words of the question count more. No model is asked for this.
`read_work_notes` opens all of them.
A read without a last page brings one page, or the next four when the page before was read. The result also names the pages that were passed over, and those that were asked for and did not fit.
Which pages were read is a list that the app writes itself, from the results of the tools. No model is asked.
The notes belong to a run, so "Answer again" and a copy of a chat see only the notes above them. Another chat of the workspace opens them with `read_work_notes`.
Only the thought of the newest step goes back to the model. This is done in the loop, so it is the same for every provider.
When a server says that a question is too long, the loop takes half of the window and asks again.
A run ends early when the same call brings the same result for the third time, or when 15 calls in a row bring nothing new. The model gets one hint first, and then it has to answer.
`node scripts/e2e/long-work-ends.mjs` tests this with a pretend model, and `long-work.mjs` with a real one.

**Documents.** A document is cut into pieces of 1,800 characters.
Before each answer, the pieces closest to the question go into the prompt, each with its file, its page and a number.
The answer names the numbers. The screen then asks `check_sources` in `cite.rs`, for each answer and each draft, and no model is asked.
A source number must have been given, a quotation must be in its passage word for word, and each value before a mark must be in that passage.
Small models often forget the number, so `name_sources` adds it when an answer or a document is saved.
It does so only where one passage has all the values of the sentence together with its words, because a wrong mark is worse than none, and never where the check would then warn about it.
What still names no source is counted, looked for in all given passages, and shown, because silence would read as "all is well".
"Check a text" (`proofread.rs`) searches for each sentence of a pasted text, and makes a draft of it in which each sentence has the number of its closest passage.
The check compares, and it does not understand. It cannot find a sentence that says something else with the same numbers, so no text of ours may say that it does.

**Diagrams.** The model writes Mermaid text, and the screen draws it.
Before a diagram is kept, Rust asks the screen to try it. A mistake goes back to the model, which corrects it.
Mermaid drops some signs from labels without an error, such as the `>` in "Pressure > 5 bar". So `diagramText.ts` puts quotes around every label and swaps those signs for look-alikes, and the finished picture gets the real ones back.
A picture is only ever shown as an image, so nothing in it can run.

**Notes and the graph.** After an answer, the helper model may keep a few notes, and it checks the graph that rules drafted from the text.
Rules decide what is saved, and a name that is not in the text is dropped.
A workspace is shared or isolated. Nothing goes into or out of an isolated one.
An incognito chat reads and writes neither, and it is deleted when it ends, when the app closes, or at the next start.

**A person's files.** The model edits a scratch copy (a git worktree), never the real folder.
The person sees the difference and says yes or no. After a yes, the project's own tests run.
Commands run without a shell. Some are allowed, some ask, and some never run.
Tests and builds run code of the folder with all rights of the person, because the scratch copy is not a closed box. So the first one in a chat asks, also the tests after a change was applied. That yes is for this chat and this folder, and it ends when the app closes (`ApprovalDesk::trust`).

**Model-written pages** run on their own origin, with no way to the network or to the app.

**The screen changes softly.** The old page stays until the new one is complete, and then they blend (`src/utils/softly.tsx`).
What a page must have before it shows itself goes through `hold`, and a page in a file of its own through `part`.
The window opens in its own color, so nothing flashes at the start.

## Decisions

| | Decision | Why |
|---|---|---|
| D1 | The loop is in Rust, inside the app | One program to ship. A run stops when the app closes. |
| D2 | Tokens are estimated from characters, and corrected with the real count after each answer | No tokenizer to ship |
| D3 | Notes are small blocks with a size limit | They always fit in the prompt, and an older version can come back |
| D4 | Checks are mechanical: the schema, `git apply --check`, and the project's own tests | A model that judges its own work is weak proof |
| D5 | Rules find the graph, and the model corrects it | Rules miss little, and a model can tell a good name from a bad one |
| D6 | The code map reads Rust, TypeScript and JavaScript | Those are the languages of this app |
| D7 | Work on files happens in a git worktree | Windows 11 Home has no Windows Sandbox |

## Tests

```bash
cargo test --lib     # in src-tauri
npx tsc --noEmit
npm run check        # small checks of the screen code
npm run app:debug    # the real app, with a port that the scripts in scripts/e2e and scripts/gate can use
```
