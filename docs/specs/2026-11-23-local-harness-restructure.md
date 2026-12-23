# Local Harness Restructure Plan

Date: 2026-11-23
Status: DRAFT for consensus
Owner: Anubhav
Supersedes: `docs/superpowers/specs/2026-08-21-verdant-intelligence-core-design.md` (see section 11)

## 0. How to read this

Section 6 holds the decisions that change the work.
If you do not answer them, the recommended option is taken.
Section 7 is the build order.
Section 9 is the task list, and it is the tracker until GitHub issues exist.

## 1. Thesis

A harness that spends free local tokens to make a mediocre model reliable.

The app is a compiler for a weak model.
It takes a vague human goal and lowers it into steps so small the model cannot get them wrong.
It checks each step mechanically before taking the next one.
The prompt is treated as a small, fixed box of memory, and one module decides what goes in it.

The edge is defensible because it is uneconomic in the cloud.
No paid API will retry every step three times and run a critic pass by default.
A local GPU will.

## 2. Verified ground truth

All items in this section were checked on 2026-11-23 unless marked otherwise.

### 2.1 Machine and models

Ollama `0.34.0`, reachable at `http://127.0.0.1:11434`.

| Model | Size on disk | Params | Quant | Declared capabilities |
|---|---|---|---|---|
| `qwen3.8:27b` | 16.5 GB | 27.3B | Q4_K_M | completion, vision, tools, thinking |
| `ornith:9b` | 5.2 GB | 9.0B | Q4_K_M | (not queried) |
| `glm-ocr:latest` | 2.1 GB | 1.1B | F16 | (not queried) |

The 27B weights plus the 9B weights come to 21.7 GB, which fits in the 24 GB card.
So a large worker model and a small helper model can both stay resident.

`qwen3.8:27b` declares `qwen35.context_length = 262144`.
That number is not reachable on this hardware, because the weights already take 16.5 GB and the KV cache must fit in what is left.
The real usable window is unknown and must be measured in Phase 0.

Schema-constrained output works.
A JSON schema was posted in Ollama's `format` field to `ornith:9b` at temperature 0.
It returned valid, parseable JSON on the first attempt.

### 2.2 Code state

Repository `keiken-shin/verdant`, at commit `a1344f8` dated 2026-08-22, working tree clean.
Nothing has been built since that date.
`gh issue list` returns no open issues, so there is no tracker.

What exists and works:

- Chat with sessions, message trees, variants, forking, and streaming from Ollama.
- Projects with instructions, a knowledge base of files, and personas.
- A canvas panel that renders multi-version artifacts.
- A pipeline editor that really runs, with a topological sort and prompt chaining at `src/components/pipelines/PipelineEditor.tsx:72`.
- A knowledge graph built by one LLM call per session at `src/services/graphExtraction.ts:31`.
- A memories table with a CRUD page.

What is missing or broken, verified in code:

- One tool exists, `web_search`, at `src-tauri/src/tools/mod.rs:8`.
- The agent loop is a recursive closure inside a React page at `src/pages/ChatPage.tsx:337`, and it has no step cap.
- Memories never reach any prompt. Nothing reads them into context.
- The knowledge graph is never read back into a prompt. It only feeds the React Flow page.
- Context overflow is handled by slicing the string and appending a warning, at `src/services/sessionContext.ts:105`.
- Every Tauri command is a synchronous `pub fn` holding a single mutex, so one slow command blocks all IPC.
- `fork_session` copies messages with a SELECT that omits `tool_calls` and `tool_call_id`, at `src-tauri/src/commands/sessions.rs:223`, so forking a tool-using chat loses the tool calls.
- There are no tests and no lint step.

Carried from the 2026-09-17 audit, not re-verified today:

- Stop saves "Error: Request cancelled" and loses the output.
- Tools toggled before the first message are ignored.
- Regenerate after a tool call does nothing.
- `read_object_*` commands will read any path on disk.
- File "Summarize" always fails, because it looks up provider id `ollama` while the seed row is `provider-ollama-default`.
- `src-tauri/target` is about 7.5 GB and stale from an older checkout path.

## 3. What the app is, and is not

Is:

- A local-first desktop app with a GUI, for chat, co-work, and code.
- An agent harness: a loop, tools, permissions, memory, skills, and checks.
- Honest about a small model, with a visible context budget and visible receipts.

Is not:

- An inference engine. Ollama does that.
- A model benchmark or a leaderboard.
- A cockpit that drives cloud agents such as Claude Code or Codex.
- Multi-user, a server, or remotely hosted.

## 4. The four principles

Every later decision in this document follows from these.

**P1. The context window is the scarce resource. Treat it like RAM.**
The prompt is a small fixed box.
Memory blocks, the code map, file excerpts, history, and skills all bid for space.
One module decides who gets in, and it reports what it cut.
This is why memory is organised as blocks: a block is a fixed-size slot that the agent rewrites, while a chat log only grows.

**P2. Tokens are free. Buy reliability with them.**
Retry with the error fed back into the prompt.
Run a step more than once and keep the attempt that passes a check.
Run a cheap critic pass on the small model.

**P3. Constrain the output. Do not ask politely.**
Every tool call and every structured decision goes through Ollama's `format` field with a JSON schema.
Malformed tool calls stop being possible, instead of being handled.

**P4. The harness plans. The model does one small step.**
The task list lives in SQLite, not in the model's head.
The model receives one step plus only the context that step needs.

## 5. Architecture

### 5.1 Three modules

**Context assembler.**
Input: the task, and a token budget.
Output: the exact prompt, plus a record of what was included and what was cut.
Sources bid for space in a fixed priority order, each with a hard cap.
This module does not exist today in any form.

**The loop.**
One user turn becomes many model calls over minutes, with retries and samples.
It runs outside the React tree, so navigating or reloading the UI cannot kill a run.
It emits events; the UI subscribes and renders.

**The checker.**
Every step makes a claim, and every claim type has one cheap mechanical check.
A model's opinion of its own work is not a check.

### 5.2 Where the code lives

The loop goes into Rust, inside the existing Tauri process.
No separate daemon, and no second language runtime.

This is a deliberate reversal of the 2026-08-21 draft, which chose a TypeScript daemon.
That choice existed only because the vendor SDKs it had to call were TypeScript-native.
There are no vendor SDKs now.
Ollama is a plain HTTP API, tree-sitter is a Rust library, and Tokio is already a dependency.

Proposed layout under `src-tauri/src/`:

```
core/
  loop.rs        run lifecycle, steps, retries, cancel, step cap
  events.rs      the event type and the emitter to the webview
  context.rs     the context assembler: sources, priorities, caps, calibration
  blocks.rs      memory blocks: read, agent edits, compaction
  check/         one file per checker (schema, diff, tests, typecheck)
  tools/         one file per tool (read_file, edit_file, run_command, web_search)
  permission.rs  the safe / ask / auto policy and the allow-list
  map.rs         tree-sitter symbol map (Phase 4)
  ledger.rs      runs, steps, events, checks tables
```

The React side keeps the stores pattern and gains one store, `runStore`, keyed by run id.
`messageStore` keeps its single streaming slot for plain chat and is not reworked.

### 5.3 One database

New tables go into the existing `verdant.db`, with migrations.
The 2026-08-21 draft wanted a second database only because it wanted a second process.
One process means one database.
The file is renamed at the rebrand, in Phase 6.

## 6. Decisions requested

If you do not answer, the recommended option is taken.

**D1. Loop location: Rust in-process, or a Node sidecar daemon?**
Recommended: Rust in-process.
Fewer moving parts, one binary to ship, no port and no auth token, and the Rust toolchain is already set up.
Cost: background runs stop when the app quits. That is accepted for v1.

**D2. Token counting: calibrated character estimate, or a real tokenizer?**
Recommended: calibrated estimate.
Keep the existing four-characters-per-token rule, then correct the ratio from the `prompt_eval_count` that Ollama returns after every call.
This is self-correcting and adds no dependency.
A real tokenizer crate is the upgrade path if the error stays above about 10 percent.

**D3. Memory blocks in v1: how many, and who edits them?**
Recommended: three fixed blocks, agent-editable, each with a hard character cap.
`persona`, `user_facts`, and `task_state`.
Two tools, `memory_append` and `memory_replace`.
When a block exceeds its cap, the small model compacts it.

**D4. Checkers in v1: which ones?**
Recommended: three.
JSON schema conformance, which is already proven to work.
Diff applies, using `git apply --check`.
Tests and typecheck, detected from `package.json` scripts and `Cargo.toml`.
Quote grounding and memory contradiction checks are deferred to v2.

**D5. Kind B graph: rewrite or reuse?**
Recommended: reuse.
Keep `src/services/graphExtraction.ts` as it is, point it at memory indexing, and add dedupe on write.
Without dedupe the index fills with near-duplicate nodes and gets worse than plain text search.

**D6. Code map in v1 or v2?**
Recommended: Phase 4, with two tree-sitter grammars, Rust and TypeScript.
Those are this repository's own languages, so the app can dogfood on itself.

**D7. Isolation for file edits and commands?**
Recommended: a git worktree per run, plus an allow-list, plus a confirm gate.
Windows 11 Home has no Windows Sandbox, so worktrees are the practical isolation.

**D8. Pipeline editor: delete or hide?**
Recommended: hide.
Remove the route and the sidebar entry, and leave the files in place.
It is a one-line change and it is reversible.
Its chaining logic moves into the loop as a recipe file.

## 7. Phases

### Phase 0. Reality gate

Goal: find out whether the thesis is true, before building on it.
Budget: about one day.
No app changes. Standalone scripts only, checked in under `scripts/gate/`.

Work:

1. Pick three real tasks, one chat, one co-work, one code.
2. Measure the real usable context window for `qwen3.8:27b`, by raising `num_ctx` until the GPU refuses or output quality collapses.
3. Run each task five times through a plain loop. Record the pass rate. This is the baseline.
4. Add only two things: schema-constrained output, and one mechanical check with a retry.
5. Run each task five times again. Record.

Done when: both numbers exist in `docs/gate/2026-11-xx-gate-results.md`, with the raw transcripts.

Gate: if the pass rate does not move, stop and rethink the thesis.
This result is reported either way, including a bad one.

**DONE, 2026-11-23. Results: `docs/gate/2026-11-23-gate-results.md`.**

The gate passes, and it corrected this plan on two points.

A sixth step was added during the run, because steps 3 to 5 as written above
could not answer the question. Step 4's two things, schema plus a checked
retry, gave **zero** correctness lift: 0.67 against 0.67. The one task that
was hard failed under both conditions, because nothing in the loop let the
model find out which file paths were real.
Adding one read-only `list_dir` tool took that task from 0 out of 5 to 5 out
of 5, every run on the first attempt.

So the thesis holds in a narrower form: **a local model becomes reliable when
it can look things up, not when its output is constrained.**

What this changes below:

- Phase 1, the tools and the loop, is the whole bet. It comes before the
  context assembler, not after it.
- The schema layer stays, but re-justified. It buys about 11 times faster
  generation and parser safety. It buys no accuracy.
- The usable context window is **32768**, not the advertised 262144, and
  recall across it is reliable, 12 of 12.
- Characters per token is **3.22**, measured. The `~4` heuristic in
  `src/services/sessionContext.ts` under-counts tokens by about 24%.
- A thinking model returns its reasoning in a separate field and shares one
  token budget with it. A low output cap returns an empty answer and no error.
  The loop must treat `done_reason: "length"` as a failure.

### Phase 1. Get the loop out of React

Goal: a run survives UI navigation, can be cancelled cleanly, and cannot loop forever.

Work:

- Add `core/loop.rs`, `core/events.rs`, and the `runs`, `steps`, and `events` tables.
- Move the logic of `runStreamLoop` from `src/pages/ChatPage.tsx:337` into Rust, with a step cap.
- Stream events to the webview; add `runStore` on the React side.
- Make the commands async so one slow call stops blocking IPC.
- Fix the `fork_session` SELECT at `src-tauri/src/commands/sessions.rs:223` to carry `tool_calls` and `tool_call_id`.
- Fix stop, so cancelling keeps the partial output instead of saving an error string.
- Hide the pipeline editor route.

Done when: a tool-using run completes with the chat page closed, stop keeps partial output, forking keeps tool calls, and `cargo test` covers the step cap and the cancel path.

**BUILT, 2026-12-09.** What landed, and what it cost.

New Rust module `src-tauri/src/core/`:

| File | What it holds |
|---|---|
| `tools/mod.rs` | the registry, and the path guard that confines every file tool to the project folder |
| `tools/files.rs` | `list_dir`, `read_file`, `glob_files`, `grep_files` |
| `tools/web.rs` | `web_search`, moved off the blocking HTTP client |
| `run.rs` | the loop: streaming, step cap, cancel, tool dispatch, the commands |
| `events.rs` | `RunEvent` and the single `run://event` channel |
| `ledger.rs` | the `runs`, `steps` and `run_events` writes |

Migration `010_runs.sql` adds `runs`, `steps`, `run_events` and
`projects.workspace_root`.

On the React side, `runStore` listens on one app-level event channel and feeds
the existing streaming slots, so the chat UI did not have to change.
`toolStore` fetches the tool list from Rust, which removed the hard-coded
single-tool array in `src/services/toolExecution.ts`; that file is gone.

**Five read-only tools, and nothing that writes.**
`edit_file` and `run_command` are deliberately not here. They need the
worktree isolation and the permission gate of decision D7, and shipping them
without that is the one shortcut in this plan that would actually be unsafe.
So Phase 1 makes the model able to *look*, which is exactly what the gate
measured as the thing that matters, and no more.

**Deviations from the plan above, with reasons:**

- `loop.rs` is `run.rs`, because `loop` is a Rust keyword.
- `context.rs`, `blocks.rs`, `check/`, `permission.rs` and `map.rs` are not
  here. They belong to later phases, and the gate's result moved tools ahead
  of all of them.
- The plan said one file per tool. Four of the five share one path guard and
  one directory walker, so splitting them would have duplicated the security
  boundary four times. They live in `files.rs` together.
- The context assembler did **not** move. The webview still builds the message
  history, as it always did. That is Phase 2, and pulling it forward would have
  meant moving the project, persona and attachment logic in the same change as
  the loop.

**Also fixed on the way, from the 2026-09-17 audit:**

- `fork_session` dropped `tool_calls`, `tool_call_id` **and** `attachments`.
  All three are now carried across. The attachment loss was a second instance
  of the same bug that the audit had not recorded.
- Every Tauri command is now `async`. All 56 of them used to run on the main
  thread holding the one database mutex, so a slow call froze the whole UI.
  This was not optional once the loop started writing from a background task.
- `web_search` used `reqwest::blocking`. Called from the async loop that panics
  at runtime, so it had to move to the async client.
- Stop no longer writes `"Error: Request cancelled"` over the output.

**Known gaps, carried forward:**

- There is still no linter. Turning on TypeScript's unused-code checks reports
  70 findings across the repo, almost all pre-existing, so it is its own task
  rather than a side effect of this one. Dead code inside the files this phase
  touched was removed.
- The step cap and the cancel path are covered by `cargo test` at the level of
  the decision functions, `gate` and `after_reply`, which the loop itself
  calls. The loop as a whole is covered end to end by
  `scripts/e2e/phase1.mjs` against the real app rather than by a unit test,
  because faking a streaming model and a Tauri app handle costs more than it
  proves.

### How Phase 1 was verified

`cargo test`: 46 tests. `cargo clippy --all-targets`: clean. `npx tsc`: clean.
`npm run build`: clean.

`scripts/e2e/phase1.mjs` drives the real app over WebView2 CDP, against the
real database and `qwen3.8:27b` on the real Ollama. What it proved:

| Claim | Evidence |
|---|---|
| A tool-using run completes without its chat page open | `status=done steps=3/32`, the webview sat on another route the whole time |
| The model really calls a tool | `1:model=ok 2:tool(list_dir)=ok 3:model=ok` |
| The tool returns the truth | `list_dir` on `src-tauri/src` returned `commands/ core/ db.rs lib.rs main.rs`, which is correct |
| The model uses what it read | it answered with those five names and nothing invented |
| Steps are recorded with token counts | `866p/58e done=stop`, `973p/158e done=stop` |
| Stopping keeps the partial output | cancelled mid-generation, 4209 characters kept, no error string written over it |
| A stopped run says so | run status `cancelled` |
| Forking keeps tool calls | original 1 message with `tool_calls`, fork 1. Before the fix this was 0 |
| The file tools cannot escape the folder | `read_file` with `../../../../Windows/...` returns an error, and nothing from outside appears in any tool output |
| No run is left hanging | `active_runs` empty after every case |

Two things went wrong in the checking itself and are worth recording, because
both looked like product failures and neither was:

1. The first run reported everything broken. Ollama's container had stopped.
   The script now refuses to start unless the model answers a real request
   first, so a dead model can never again be read as a broken loop.
2. The escape check reported a leak. It was scanning the assistant's prose, and
   the model had written `127.0.0.1 localhost` from its own memory while
   explaining what a hosts file contains. No tool call was made at all. The
   check now reads only tool output. The guard itself is proved deterministically
   by `every_file_tool_refuses_to_escape_the_project` in `cargo test`, because
   the model often refuses before the guard is ever reached.

A third interruption was self-inflicted and is a note for future work in this
repo: editing anything under `src-tauri/` or creating a file anywhere in the
project while `tauri dev` is running restarts or kills the app underneath a
test. `vite.config.ts` now excludes `scripts/`, `docs/` and `dist/` from the
watcher, which removes the second half of that problem.

### Phase 2. Context assembler and memory blocks

Goal: the prompt is built on purpose, and memories finally reach it.

Work:

- Add `core/context.rs` with sources, a priority order, hard caps, and the calibration from `prompt_eval_count`.
- Add `core/blocks.rs` and the three blocks from D3, with the two edit tools.
- Replace the truncation at `src/services/sessionContext.ts:105` with a call into the assembler.
- Show the budget in the UI: what went in, what was cut, how many tokens are left.

Done when: a chat recalls a fact written to a block in an earlier session, and the UI shows a true budget breakdown.

**BUILT AND VERIFIED, 2026-12-10.** `scripts/e2e/phase2.mjs` passes 21 of 21 against the real app.

New files:

| File | What it holds |
|---|---|
| `core/context.rs` | the assembler: sources in priority order, whole-section drops with a reason, oldest-first message trim, the saved report |
| `core/blocks.rs` | the three memory blocks, with hard caps |
| `core/calibration.rs` | per-model characters per token, corrected from `prompt_eval_count` |
| `core/tools/memory.rs` | `memory_append` and `memory_replace` |
| `migrations/011_context.sql` | `memory_blocks`, `model_calibration`, `context_reports` |
| `src/components/memory/MemoryBlocks.tsx` | the block editor, on project settings and on the Memories page |
| `scripts/e2e/phase2.mjs` | the end-to-end check |

Priority order: tool definitions, persona, memory, project instructions, project files, earlier chats.
The conversation is promised half the budget before the optional sections are offered any.
A quarter of the window is kept back for the answer, because a thinking model spends it on hidden reasoning.

**Deviations from the plan above, with reasons:**

- Block compaction on the small model (T2.5) is not built, on purpose.
  A full block refuses the write and tells the model to use `memory_replace`.
  Compaction would let a 9B model decide which of the user's facts to throw away, with no check and no undo.
  This needs your sign-off.
- The context assembler runs once, at the start of a run.
  Tool results added during the run are not re-budgeted.
  Each tool output is capped at about 7500 tokens, so this only bites on a long run with many large reads. Tracked as T2.15.

**Found and fixed during the audit of the first draft of this phase:**

- The Rust port read project files from the old `content_text` column. Files added since the object store arrived keep that column empty, so **no file text reached any prompt**. It now reads the object store, and accepts an object id only as a bare file name.
- It also ignored each file's include mode. A file marked "reference only" was sent anyway, and a file marked "summary" sent its full text.
- Tool definitions are part of the prompt but were not counted, either in the budget or in calibration. Both count them now.
- The saved report dropped the free tokens, the ratio and the trim count, so the UI could not show it again after a reload. The whole report is stored now.
- The breakdown panel was written but never placed. It is now the chat header's context pill, which used to show the last call's tokens against the whole window, for whichever chat ran last.
- The send box still estimated the whole history at 4 characters per token, and refused to send a long chat that the assembler would have trimmed. It now judges only the new message, at 3.22.
- Deleting a project left its memory blocks behind.
- Chats outside a project write to the global blocks, but nothing let the user see or edit those. The Memories page now does.

**Found by the end-to-end run, and fixed:**

- Tool definitions are JSON, and JSON costs far more tokens per character than text. Measured on `qwen3.8:27b`:

  | Text | Characters per token |
  |---|---|
  | Prose, this spec | 3.71 |
  | Code, `context.rs` | 3.86 |
  | Tool definitions, as sent | 2.53 |

  Counting them at the text ratio under-counted their cost. Folding them into calibration dragged the text ratio from 3.22 down to 2.92 after a single tool-using chat, so every later estimate got worse, not better.
  Tools now have their own ratio, `TOOL_CHARS_PER_TOKEN = 2.53`, and are taken out of every calibration sample.
- The text ratio of 3.22 from the Phase 0 gate is low for plain prose and code, which read at 3.7 to 3.9. It is kept as the starting point because it errs on the safe side, over-counting, and calibration moves it up from there.

### How Phase 2 was verified

`cargo test`: 95 tests. `cargo clippy --all-targets`: clean. `npx tsc`: clean. `npm run build`: clean.

One fact checked against the real Ollama before relying on it: `prompt_eval_count` reports the full prompt even when the prompt is cached. Two identical calls both reported 1215. So calibration does not drift on the second step of a run.

`scripts/e2e/phase2.mjs` drives the real app over WebView2 CDP, against the real database and `qwen3.8:27b`. What it proved:

| Claim | Evidence |
|---|---|
| The model writes to memory with a tool | `2:tool(memory_append)=ok`, block now `The user's cat is called Biscuit.` |
| A separate, later chat recalls it | answer `Your cat is Biscuit, and the build server is Pumpernickel.` |
| A project file's text reaches the prompt | the same answer; the name lives only in the file, in the object store |
| A project's memory stays in that project | the global blocks do not contain the fact |
| The report adds up | sections sum to 2589, budget 24576, free 21987 |
| The estimate is close to the truth | estimated 2589, model read 2287, 13% over, the safe direction |
| Tools are charged when on, and not when off | 512 tokens with two memory tools, no tool section without |
| The header shows the report after a full reload | pill `11%`, panel lists memory, project files, conversation |
| The panel opens under the pill and closes on Escape | measured boxes, then `:popover-open` count 0 |
| Deleting a project takes its memory | no orphan blocks left in the database |

The first run failed the estimate check at 26%, which is how the tool-ratio fault above was found.
That check also used a 105-token prompt, where the chat template's own 13 tokens are over a tenth of the count, so the script now uses a real-sized file.

`scripts/e2e/phase1.mjs` still passes, 23 of 23, after its tool counts were updated from five to seven.
All test data from both scripts was removed, and the database was checked for leftovers.
A backup taken before migration 11 is at `%APPDATA%\com.verdant.app\backup-phase2-sqlite-20261210\`.

### Release R1. Company pilot, Monday 2026-12-14

Added 2026-12-10. This comes before Phase 3.

The app goes to a team that is moving from Open WebUI to a local model, for confidential documents.
They chat over those documents and write technical documents from them.

What was decided with you on 2026-12-10:

- Setup: each person installs the desktop app, and every copy talks to one Ollama on a shared GPU server.
- Documents in: PDF, Word, Excel, text and Markdown, images. Videos and YouTube links were also named.
- Documents are mostly long, 50 pages or more. So they cannot be sent whole: the app must search them and send only the relevant parts (RAG).
- Documents out: Word by default, sometimes Markdown or PDF.
- Memory: `user_facts` is global and follows the user into every chat. A project's own memory stays in that project unless the user shares it.
- Memory: a full block must not stop the work. It is compacted, with the old text kept so it can be undone.
- Memory: the old `memories` list goes away. Its rows, if any, move into `user_facts`.

Why Phase 3 waits: this team does not need the model to edit files or run commands. It needs it to read long documents reliably and to write good ones.

#### R1 built so far (2026-12-10)

How a document gets to the model:

1. A file is read the moment it is added, in `core/docs.rs`. PDF text is read page by page, Word keeps its heading levels as Markdown `#`, and each Excel sheet becomes one page of rows.
2. The text is cut into pieces of about 1,800 characters, with 200 characters of overlap, never across a page.
3. Each piece is embedded by `qwen3-embedding:0.6b` on the Ollama server and stored in SQLite, with its file and page.
4. Before each answer, the user's message is searched against the pieces. Two rankings are merged: closeness in meaning (the vectors) and shared rare words (BM25). The best 8 pieces go into the prompt, each labelled with its file and page.
5. The model also has a `search_documents` tool. It is on automatically in any chat that has documents.

Rules:

- A document up to 24,000 characters (about 6,500 tokens) is sent whole. A longer one is searched. A project file can be switched between "Search", "Whole file", "Summary" and "Only when asked".
- A piece takes part in a search only if it is close in meaning (cosine 0.35 or more) or shares a rare word with the question. So an off-topic question adds nothing.
- Meaning alone was not enough. In the test manual, "main relief valve" matched the many "proportional control valve" pages better than the one page with the answer. The rare word "relief" fixed it. This is why the keyword ranking exists.
- When passages do not all fit in the prompt, the weakest are left out first, and the context report says how many.
- A chat attachment is read before the chat exists. It gets its owner when the message is sent. A removed attachment, or one never sent before a restart, is deleted with its text and its stored file.
- Deleting a chat or a project deletes its documents.

Evidence (`scripts/e2e/r1-docs.mjs`, against the real app, 19/19 passed):

| Check | Result |
| --- | --- |
| 60-page PDF read | 60 pages, 66 pieces, 100,350 characters, read and embedded in 2.8 s |
| Fact from page 37 | answered with "1,800 operating hours" and "HK-7731", cited "(HP-400 Maintenance Manual.pdf, p. 37)" |
| Short Word and Excel files sent whole | price 412.50 from the workbook, engineer's name from the Word file |
| File set to "Only when asked" | no passages added automatically; the model searched with the tool and answered "420 mm" from page 52 |
| Long PDF attached in a plain chat | answered "330 bar" from page 12, after the keyword ranking was added (it failed before) |
| Off-topic question | no passages added |
| Delete a chat, delete a project | their documents are gone |
| Scores (matching / other topic / off topic) | 0.859 / 0.326 / 0.169 |

The test files are made by `scripts/e2e/make-fixtures.py`.
Phase 1 (23/23) and Phase 2 (22/22) still pass, with Phase 2 updated for the global `user_facts`.

### Phase 3. Tools, checks, and isolation - BUILT 2026-12-19

Goal: the app can change files and run commands, safely, and prove what it did.

Done when: a run edits a file in a worktree, runs the tests, fails a check, retries, passes, and you approve the diff.
**Met**, end to end in the running app, with the real model, in one run of 14 steps:
`npm test` failed, the model read the files, used `edit_file`, ran the test again and got the command wrong, ran it a third time, and it passed.
The project itself still failed at that point, because nothing had been approved yet - which is the whole point of the worktree.
`scripts`-free e2e in the scratchpad drove the window's own `invoke`, pressed the real buttons, and read the files on disk.

#### What was built

- **T3.1 Tools - done.** `edit_file`, `write_file`, `run_command`, in `core/tools/edit.rs`.
  `edit_file` replaces an exact piece of text rather than applying a model-written diff.
  The gate measured why: a 27B model produces a correct unified diff rarely and a correct exact-match replacement reliably, and "that text appears 3 times" is something it can act on where "patch does not apply at line 42" is not.
  They are offered **only** when the run has a scratch copy, so a session without one gets exactly the Phase 1 tool set.
- **T3.2 `core/permission.rs` - done.** Pure: it parses text and returns a decision, and never touches the filesystem or spawns anything, which is what makes a security boundary testable.
  Three rules shape it: no shell ever; allowed means reading the repository and building or testing it; some programs never run however the question is phrased.
- **T3.3 A worktree per run - done.** `core/worktree.rs`. Detached, so no branch is left behind, and under the app's data folder, so a run in flight never shows up in the person's file explorer or their own `git status`.
  Approve applies the patch to the working tree and commits nothing: their branch, staging area and history are left exactly as they were.
- **T3.4 Schema conformance - done, by the tools themselves.** Each tool validates its own arguments and returns a mechanical error the model acts on. A separate checker would be a second copy of the same rule.
- **T3.5 Diff applies - done.** `Worktree::applies_to_project`, `git apply --check`. It is also what makes approval honest: there is no point showing a diff and a button if pressing the button would half-apply it. The Apply button is replaced by the reason when it would not fit.
- **T3.6 Tests and typecheck - done.** `core/checks.rs` reads `package.json` and `Cargo.toml` and tells the model, in the prompt, how this project checks itself. Only when the run can change files: telling a read-only run how to run the tests is prompt it cannot use, paid for in tokens.
- **T3.7 Retry - done, by the existing loop.** A failed check comes back as tool output and the model acts on it. Seen working: the model ran `npm run typecheck`, read the failure, and reported it rather than claiming success.
- **T3.8 Path traversal in `read_object_*` - fixed.** The four Tauri commands in `commands/objects.rs` joined a web-view-supplied id straight onto the object folder. `delete_object` was the dangerous one. One guard, `object_path`, now requires a UUID; `core/docs.rs` uses it too, so there is one rule rather than three copies.

#### Decisions made while building

- **D7 confirmed: no shell, ever.** The command string is parsed into a program and arguments and spawned directly.
  This is not a detail: an allow-list that checks the first word is worthless if a shell gets the string afterwards, because `git status && rm -rf .` passes any check that only looks at `git`.
- **Approval is a real wait.** The loop parks on a channel; it does not poll. Cancelling a run closes its questions, so a cancelled run never sits waiting on a prompt nobody will answer. Every failure path - cancel, shutdown, a dropped window - reads as **no**.
- **A reloaded window can find its question again** (`pending_permissions`). Without it, reloading while a run is parked left the run waiting for an answer that no longer had a button to come from, and the only way out was to cancel.
- **A run that cannot make a scratch copy does not start.** Quietly dropping the write tools looks like the app ignoring a switch the person deliberately turned on. The error says to run `git init`.
- **A run that changed nothing discards its own scratch copy.** Found by checking `git worktree list` after testing: an unreviewed worktree stayed forever, filling the disk and cluttering the person's own repository.

#### Bugs this phase found, that tests had not

- **The editing switches never appeared in the tool menu.** `list_tools` built its context the way a run does, and the write tools are absent until a run has a worktree, so the menu never offered them and nothing could be switched on. No unit test caught it: every test built a context by hand. `list_tools` now asks `worktree::usable` and reports `can_edit` with a reason.
- **A newline parsed as a space.** `cargo test\nrm -rf .` flattened into one command that was neither, because whitespace was handled before the shell characters. Caught by a test written for exactly that.
- **Windows verbatim paths broke git.** `fs::canonicalize` returns `\\?\C:\...`; git reads the leading slashes as a URL-ish prefix and fails. Every path handed to git now goes through `git_arg`.
- **`npm` is not an `.exe`.** On Windows `npm`, `npx` and `tsc` are `.cmd` shims, and `Command::new("npm")` simply fails. The OS only applies `PATHEXT` when a shell is involved, and there is deliberately no shell, so `exec::resolve_program` does the lookup by hand.

#### Not a bug, worth knowing

Approving a change can rewrite **every** line ending in the file, not just the edited line.
This is git doing what the repository's own config asks: with `core.autocrlf=true`, `git apply` writes CRLF.
Checked rather than assumed: `git checkout -- <file>` produces exactly the same bytes, and the worktree checkout had CRLF all along.
The app does not pin `core.autocrlf`, on purpose: it goes through git precisely so a project gets the line endings its own config asks for.

#### Still open in Phase 3

- **A worktree with changes nobody answers is kept forever.** That is correct while the diff is waiting, but there is no housekeeping for a person who never answers. Filed as T9.15.
- **The permission prompt has no keyboard shortcut.** Enter is deliberately not "allow". Whether a shortcut is wanted at all is a design decision, not an oversight.

### Phase 4. The code map - BUILT 2026-12-19

Goal: a big repository fits in a small prompt.

**Done when, and it is done.**
Asked "which file defines `drive`, and on which line?" against this repository, the model answered `src-tauri/src/core/run.rs, line 475` in **one step with no tool call at all**, reading it straight from the map.
Line 475 is `async fn drive(`.
The graph page draws the map: 154 files, 1407 definitions, 444 imports.

#### What was built

**T4.1 tree-sitter for Rust and TypeScript.**
`tree-sitter` 0.27.3 with `tree-sitter-rust` 0.24.2, `tree-sitter-typescript` 0.23.2 and `tree-sitter-javascript` 0.25.0.
The symbols come from each grammar's own shipped `tags.scm`, so upstream keeps them right as the languages change.
Parsed, never pattern-matched: a test proves a `fn` inside a comment or a string is not reported as a definition.

**T4.2 the map, built and cached.**
`core/map.rs`: `Symbol { name, kind, line }`, `FileMap { path, language, symbols, imports }`, `CodeMap`.
`MapCache` holds what was read per file, keyed on size and modified time, so a rebuild only parses what changed.
Measured on this repository in a release build: a cold build is 321 ms; a warm one in the running app is **18 ms**.

**T4.3 the map as a context source.**
New `Kind::CodeMap` in the assembler.
It is offered only when the run has file tools, because a map is a set of places to look and without `read_file` the model cannot go to any of them.
Built from `ctx.root`, which is the scratch copy when a run can edit, so the model's map matches the files it is changing.

**T4.4 the graph page draws it.**
An **Ideas / Code** switch on the Knowledge Graph page, and a project picker when more than one project has a folder.
In Code it shows one node per file with its name and how much it defines, coloured by language, with one arrow per import.
Click a file and only its own imports stay lit; the rest drop away.
Phase 5's T5.3 wants two indexes on this page, so this is a switch rather than a replacement.

#### Decisions made while building

- **Imports are parsed, not scanned, and include fully-qualified paths.** A `use`-only reader reported no link between `run.rs` and `map.rs`, which plainly depend on each other: `run.rs` calls `crate::core::map::build` without importing it.
- **A specifier is matched against files that really exist**, by the tail of its path, instead of reimplementing each language's resolver. One rule covers `crate::core::map`, `@/stores/runStore` and `./sibling`. A package from outside the project matches nothing and is dropped, so there is never an arrow to a file the model cannot open.
- **An ambiguous import is not guessed.** Two files with the same tail means no edge. A wrong arrow is a false claim about someone's own project.
- **The map is rendered to the room left in the prompt, not to a fixed size.** The assembler decides, because how much fits is only known once the sections above it are paid for.
- **No cache in the database.** It is derived from files that are right there, a stale row would be worse than no row, and losing it on restart costs one slow build.
- **The map comes before the document passages**, and takes the room it needs. A map exists only when the project has a folder of code, so a project of documents alone has none and loses nothing.

#### Bugs this phase found that tests had not

1. **TypeScript's own tags query finds almost nothing.** It covers only what TypeScript adds: interfaces, signatures, abstract classes. A plain `class` or `function` is JavaScript syntax and its patterns live in the JavaScript grammar, which the TypeScript crate does not ship. Joining the two took the map from **73 files to 154** and from 809 definitions to 1385.
2. **The query was compiled once per file.** Mapping this repository took **13 seconds**. The query text never changes. Compiling it once took it to 1 second in a debug build.
3. **A `.tsx` file parsed as TypeScript loses every symbol.** The first element becomes an error node. TSX is its own grammar. A test holds that line.
4. **The cache evicted the project every time a run edited anything.** One cache serves every project, and a run that can edit maps its worktree, so pruning everything not seen in that walk threw away the project's own entries. Now it prunes only under the root just walked.
5. **`render` ran past its own budget.** It spent the whole budget on the first files, then added the remaining file names on top: a 15124-character budget produced 18882. The assembler then dropped the section **whole**, so the prompt had no map at all. Now the file names are paid for first and the rest is spent upgrading files to their symbols.
6. **The map was in the prompt and useless.** At a fixed cap of a tenth of the window it came through as 154 file names with no definitions. The report said "code map, 4349 tokens, included", and the model went back to searching the files one by one: 5 steps with `grep_files` and `read_file`. A test now fails if a map that has room is still trimmed.
7. **A bad project id leaked `Query returned no rows` to the screen.**

#### A known limit, not a bug

On a repository this size with a 32768-token window, the map needs about 9300 tokens and the document passages are then dropped, which the context report says in plain words.
That is the right trade for a project of code, and a project of documents has no map at all.
A smaller repository fits both; this one does not.

#### Still open in Phase 4

- **T9.16: the code map has no relevance ranking.** Every file is treated alike, so on a repository larger than this one the files the question is about may be the ones trimmed to a bare name. Ranking needs the question, which is Phase 5 territory.
- **References are not collected.** The plan said "symbols, definitions, references, and imports". Definitions and imports are built; references between symbols are not. `grep_files` answers "who calls this", and a half-right reference graph would be worse than none. Filed as **T9.17**.


### Phase 5. Surfaces

Goal: the three faces, on the same core.

Work:

- A run view: the event stream, the diff, the check results, and inline permission prompts.
- A task list the harness owns, visible and editable.
- Keep the canvas as it is.
- Point the graph page at two indexes: the code map, and the memory index.
- Role split: `qwen3.8:27b` works, `ornith:9b` summarises, extracts, titles, critiques, and dedupes.

Done when: all three task types from Phase 0 run from the GUI, start to finish.

**BUILT 2026-12-20.** T5.1 to T5.4 are done; T5.5 is done except the critic
pass. The canvas is untouched, as the plan says.

**Done-when met: 3 of 3, through the app's own commands, on `qwen3.8:27b`.**
The three Phase 0 task shapes were run again, this time from the GUI rather
than from `scripts/gate/run-gate.mjs`, and scored the same mechanical way.

| Task | Result | How it went |
|---|---|---|
| `inventory` | PASS | 81 of 81 command names, none missing, none invented. 3 steps, one `read_file`. |
| `tasklist` | PASS | 4 file paths, all of them real. 8 tasks written with `set_tasks`, two already ticked off. 14 steps. |
| `patch` | PASS | `edit_file` on a real constant, one permission prompt answered, the diff holds the change. 5 steps. Nothing applied to the repository. |

The first attempt scored 1 of 3, and both failures were real faults, not the
model's:

1. **`set_tasks` was defined but never offered.** The loop only offers a tool
   the person switched on. `create_file` is force-added for that reason;
   `set_tasks` was not, so the task list could never be written to. Planning
   now needs no switch either, and it is hidden from the tool menu like
   `create_file`.
2. **The scratch copy is the project as last committed.** `git worktree add
   --detach HEAD` means uncommitted work is not in the copy. The patch task
   asked for a file that had not been committed, so the model searched for it,
   could not find it, and gave up after four steps - correct behaviour, with
   no way to know why. The run now opens with a line naming the uncommitted
   files and saying they are not there. See T9.21 for what is still open.

**The critic pass is deliberately not built.**
P2 says "run a cheap critic pass on the small model".
The Phase 0 gate already measured that family of idea and found nothing in it:
condition B, which added schema-constrained output plus a mechanical check plus
retries, scored 0.67 against the baseline's 0.67.
Only tools moved the number, from 0 out of 5 to 5 out of 5.
A model critic is weaker evidence than a mechanical check, so there is no
reason to expect it to do better than the thing that did nothing, and it costs a
second model call on every answer.
It stays open as an idea, not as work in progress.
If it is ever built it should be measured the same way the gate was, and
dropped again if the number does not move.

**What the model can now plan with.**
The task list is the first piece of P4 that is real: the plan lives in SQLite,
the model is shown it on every step, and the person can edit it.
What is still missing from P4 is the other half, the harness choosing which
step runs next.
Today the model still decides that for itself; the list only records it.
That half is not in this phase's work list and is not claimed as done.

### Phase 6. Cut and rebrand

Goal: one name, one commit.
The name is chosen (T6.1). The rest is tracked in the task list, T6.2 to T6.10.

Work:

- Rename the app, the app id, the window title, the repository, and `verdant.db`.
- Remove the pipeline editor files.
- Rewrite `README.md` around the harness, not around the knowledge graph.
- Add a migration that renames the database file in place.

Done when: a fresh clone builds and runs under the new name, and an existing install migrates without data loss.

#### Rebrand done so far (2026-12-10, branch `feat/anukri-rebrand`)

The name is **Anukri** (अनुकृ): anu, alongside, and kri, to do.
It is meant as a public product, not only for the pilot.

- Renamed: product name, window title, app id `com.anukri.app`, crate `anukri`, icons, sidebar, page title, and every string a user can see.
- Not renamed yet: `verdant.db`, the repository, and the data folder.
- The app id decides the data folder. So `data_dir()` in `lib.rs` keeps using the old `com.verdant.app` folder when it exists, and existing installs keep their data.
- `ANUKRI_DATA_DIR` points the app at another folder, so checks can run on a copy of the data.
- Look: shadcn/ui on Radix, with its own tokens. Warm paper, IBM Plex Sans and Mono, lucide-react icons.
- Light, dark and system themes. The native title bar follows the theme.
- The fonts are bundled. The app no longer loads Google Fonts, so one internet call is gone (see R1.9).
- The mark: a bindu (dot) and a shirorekha (the Devanagari headline) with one stroke hanging from it. The dot is the intent, the stroke the writing that follows.
- Checked with screenshots in the running app, in light and dark: every page, the project tabs, settings, search, the chat menus, the graph, and the confirm dialog.

## 8. What happens to each existing feature

| Feature | Decision |
|---|---|
| Chat, sessions, message trees, variants | Keep. The loop moves underneath them. |
| Canvas | Keep as is. It is the output surface. |
| Projects and knowledge base files | Keep. They become context sources with caps. |
| Personas | Keep, and promote to agent definitions. |
| Memories | Promote. From a CRUD page to blocks in the prompt. |
| Knowledge graph | Keep, and split. Kind A parser map for code, Kind B extraction for the memory index. |
| Pipeline editor | Hide in Phase 1, delete in Phase 6. Its chaining becomes a recipe file. |
| `web_search` tool | Keep. It joins three new tools. |

## 9. Task list

This is the tracker until GitHub issues exist.
State is one of: planned, in progress, done, deferred, blocked.

### Phase 0
- T0.1 Pick three gate tasks. **done, needs your sign-off.** Three repo-grounded tasks were used: `inventory`, `patch`, `tasklist`. Two of them, `inventory` and `patch`, turned out to sit at 100% under the plain baseline, so they measure nothing and should be replaced for any future gate. That is tracked as T0.7.
- T0.2 Measure the real usable context window. **done.** Two axes. Axis 1, VRAM fit: 32768. Axis 2, recall: 12 of 12 hits, and 3.22 characters per token.
- T0.3 Baseline runs, five each. **done.** 0.67 overall.
- T0.4 Add constrained output and one check, rerun. **done.** 0.67 overall. Zero lift.
- T0.5 Write the gate results file. **done.** `docs/gate/2026-11-23-gate-results.md`.
- T0.6 Add a tool-equipped condition and rerun. **done.** Not in the original plan. Added because T0.3 and T0.4 could not answer the question. 5 of 5, up from 0 of 5.
- T0.7 Replace the two saturated gate tasks. **done 2026-12-23.** `inventory` and `patch` are gone. `scripts/gate/documents.mjs` asks two questions in the real app: a value that a newer revision changed (new value, new file, its page), and one that no document answers (say so, give no number). `qwen3.8:27b` passed both, 4 of 4 each. The third candidate, a Word file with a table, was not picked.
- T0.8 Replace the 4-chars-per-token heuristic in `src/services/sessionContext.ts` with the measured 3.22. **done in Phase 2.** Rust starts at 3.22 and calibrates per model. The send box uses 3.22.
- T0.9 Treat `done_reason: "length"` as a failure in the loop, and budget for reasoning tokens on thinking models. **planned**, belongs to Phase 1.

### Phase 1
- T1.1 `runs`, `steps`, `events` tables and migrations. **done.** `migrations/010_runs.sql`, schema version 10.
- T1.2 `core/events.rs` and the webview emitter. **done.** One channel, `run://event`. Token events are emitted but not stored.
- T1.3 The loop with a step cap. **done.** `core/run.rs`, not `loop.rs`: `loop` is a Rust keyword. Default cap 32 steps, stored per run, overridable by the `run_step_cap` setting.
- T1.4 `runStore` on the React side. **done.** Plus `toolStore`, which was not planned but is needed so the tool list has one source of truth instead of two.
- T1.5 Make Tauri commands async. **done.** All 56.
- T1.6 Fix `fork_session` tool call columns. **done.** It also dropped `attachments`, which the audit had not recorded. All three columns are carried across now.
- T1.7 Fix stop, keep partial output. **done.** The loop saves the partial reply before it reports `cancelled`, and the UI waits for `run_finished` instead of clearing the screen itself.
- T1.8 Hide the pipeline editor route. **done.** Route and sidebar entry removed, files untouched.
- T1.9 The read-only tool surface. **done.** Not in the original plan; it is here because the Phase 0 gate moved tools ahead of everything else. Five tools: `list_dir`, `read_file`, `glob_files`, `grep_files`, `web_search`, all confined to the project folder.
- T1.10 `projects.workspace_root` and a folder picker in Project Settings. **done.** Not in the original plan, and the file tools are dead without it: they need a folder to be confined to.
- T1.11 Move `web_search` to the async HTTP client. **done.** Not in the original plan. `reqwest::blocking` panics when called from the async loop.
- T1.12 End-to-end check against the real app. **done.** `scripts/e2e/phase1.mjs`, driven over WebView2 CDP with the repo's own Playwright.
- T0.9 (scheduled here) Treat `done_reason: "length"` as a failure. **done.** The step is recorded as an error, the run stops, and the partial text is kept.
- T1.13 Add a linter. **done 2026-12-22**. TypeScript now refuses unused code, and the old findings are removed. Clippy is the linter for Rust. Before: The repo has none. TypeScript's unused-code checks report 70 findings, nearly all pre-existing in files this phase did not touch, so this is its own task. Dead code inside the touched files was removed.
- T1.14 Write tools (`edit_file`, `run_command`). **deliberately not done.** They need the worktree isolation and permission gate of D7. Scheduled with that work, not here.

### Phase 2
- T2.1 `core/context.rs` with priorities and caps. **done.**
- T2.2 Token calibration from `prompt_eval_count`. **done.** `core/calibration.rs`, per model, counts tool definitions.
- T2.3 `core/blocks.rs` and the three blocks. **done.** Per project, plus a global scope for loose chats.
- T2.4 `memory_append` and `memory_replace` tools. **done.**
- T2.5 Block compaction on the small model. **decided 2026-12-10: do it**, with undo. Moved to R1.7.
- T2.6 Replace the truncation in `sessionContext.ts`. **done.** The prompt is built in Rust; the file keeps only the summary writers.
- T2.7 Context budget UI. **done.** The chat header pill opens a per-source breakdown, and reads the stored report after a reload.
- T2.8 Read project files from the object store. **done.** Not in the plan; the first draft sent no file text at all.
- T2.9 Respect each file's include mode. **done.** Not in the plan; a regression from the TypeScript version.
- T2.10 Count tool definitions in the budget. **done.** Not in the plan.
- T2.11 Send box judges only the new message, at 3.22. **done.** Not in the plan.
- T2.12 Global memory editor on the Memories page. **done.** Not in the plan.
- T2.13 Deleting a project removes its memory blocks. **done.** Not in the plan.
- T2.14 End-to-end check, `scripts/e2e/phase2.mjs`. **done.** 21 of 21.
- T2.19 Tool definitions get their own token ratio and leave calibration. **done.** Found by T2.14.
- T2.15 Re-budget tool results added during a run. **done 2026-12-22**. Old tool results leave the prompt first when a long run fills the window. Before: Each tool output is already capped at about 7500 tokens.
- T2.16 Chats inside a project do not see the global blocks. **decided 2026-12-10:** `user_facts` is global everywhere. Moved to R1.6.
- T2.17 The old `memories` list never reaches a prompt. **decided 2026-12-10:** move its rows into `user_facts` and remove the list. This machine has 0 rows. Moved to R1.8.
- T2.18 Image attachments are not counted in the budget. **done 2026-12-22**. Measured on `qwen3.8:27b`: one token for each 32 by 32 pixels, at most about 4000. The size is read from the file. Before: Calibration already ignores the samples they distort.

### Release R1, company pilot (Monday 2026-12-14)
- R1.1 Read PDF (text layer), Word and Excel into text, alongside text and Markdown. **done 2026-12-10**, verified in the app.
- R1.2 Split documents into chunks, embed them with an Ollama embedding model, store the vectors in SQLite. **done 2026-12-10**, verified. The server needs `qwen3-embedding:0.6b` pulled (goes in the R1.10 setup guide).
- R1.3 Retrieval as a context source: the chunks most relevant to the question go into the prompt, each with its file name and page. **done 2026-12-10**, verified, with hybrid meaning plus keyword ranking.
- R1.4 A `search_documents` tool, so the model can look again with its own words. **done 2026-12-10**, verified. On automatically in a chat with documents.
- R1.5 Save an answer as Word, Markdown, or PDF. **done 2026-12-10.** A Save menu on each answer. Word is built in `core/docx.rs` from the Markdown: real Word headings, numbered and nested lists, tables with a header row and column alignment, code, quotes, clickable links. Verified by opening the file in Microsoft Word through COM (headings, a 4 by 3 table, the link all present) and exporting it to PDF from Word. Markdown is saved unchanged. `scripts/e2e/r1-export.mjs` 9/9.
  **Extended 2026-12-17 to what you meant: the AI makes files, like artifacts.** You ask, for example, "summarize the findings in this conversation into a PDF", and the model calls a new `create_file` tool (title, format pdf, docx or md, the whole document in Markdown). It is always on, with no switch. The chat shows a file card under the answer: click it to read the document in a side panel laid out like a page, or press Download (to the Downloads folder, never overwriting a file there) or Save as (any folder). The document lives in the saved tool call, so the file is written when you save it, by the same code as the Save menu.
  PDF is now written straight to the file by WebView2's own print engine (`print_to_pdf`). The old way, the system print window, was tested in the app and its preview never loads ("0 sheets of paper"), with or without the test port, so it could not make a PDF. The Save menu's PDF uses the new path too.
  Evidence, in the real app with qwen3.8 on the test manual: asked for a PDF of the findings, got a card in 3 minutes; the panel shows the document; Download wrote a 2-page PDF with headings, a table, bold text and a numbered list. Asked for a Word file of the three recommendations, got a `.docx` card; Download wrote it with a real Heading 1 and the numbered items. In the dark theme the PDF page margins first printed dark; fixed, white now. Two Rust tests for the tool, one for the free file name. Not clicked: Save as (it opens the system save window, the same code the Save menu used before).
- R1.6 `user_facts` is always global (decided T2.16). **done 2026-12-10**, unit tested; Phase 2 e2e checks a chat outside the project sees the fact. The Memory page says it is shared.
- R1.7 A full block is compacted, and the old text is kept for undo (decided T2.5). **done 2026-12-10**, unit tested with no model. A "Restore previous version" button shows when there is history. Not yet seen happen with the real model: no test fills a block to its cap.
- R1.8 Remove the old `memories` list (decided T2.17). **done 2026-12-10.** This machine had 0 rows, so nothing was moved. The page, store, commands and search results are gone. The `memories` table is kept, so no data is destroyed.
- R1.9 Confidentiality: internet tools off by default, and no call leaves the machine except to the configured Ollama server. **mostly done 2026-12-17; one connection left, outside the app's control.** Checked in the installed build, not assumed. Found and fixed: (1) a picture link in an answer made the screen load it from the internet, so a hostile document could make the model leak data in the address; now a security policy (`tauri.conf.json`, `csp`) blocks every outside load, and such pictures show as a plain link. (2) The `http` plugin let the screen call any address through Rust, past the policy; it is removed, and the few screen-side Ollama calls go through one Rust command that allows only four Ollama paths (`core/ollama.rs`, `ollama_call`). (3) The canvas runs model-written HTML; it now runs on its own origin (`core/canvas.rs`) where scripts work but nothing can reach the network or the app's commands. (4) The WebView2 engine itself called Microsoft (Edge feature settings, component updates, network error reports) and looked up `wpad`; engine flags in `tauri.conf.json` (`additionalBrowserArgs`) stop all of these. Evidence: the engine's network log shows no outside address in 90 s; a connection watcher on the app's processes saw only Ollama during a chat. **Still open, now identified 2026-12-18:** at start the WebView2 main process opens one TLS connection to Microsoft's Office front door (certificate `outlook.com`). It is `substrate.office.com`: WebView2's built-in Microsoft sign-in library (`oneauth.dll`, loaded with the Windows account manager, WAM) uses the Windows Microsoft account to fetch that account's own profile (`profileb2/v2.0/me/V1Profile`) and picture (`imageB2/v1.0/me/image`), app ID `000000004835BC29` (Microsoft Edge). Proof: read from the WebView2 main process memory without admin rights (reply headers `ServiceName=Default.profileb2` and `Default.ImageB2`). It goes through WinHTTP, not the web stack, which is why the network log missed it. No Anukri data is sent. Tried and did not stop it: about 25 Edge switches (`msImplicitSignin`, `msOneAuthWAM`, `msLoadOneAuthInBackground`, `msEdgeOSAccountInfoSubstrate`, `msPrimaryOSAccountInfoCache`, `msSingleSignOnOSForPrimaryAccountIsShared` and other sign-in and SSO switches), and WebView2 private mode (`incognito`). Only a firewall rule for `msedgewebview2.exe` would stop it; not tested (needs admin). The setup guide says so plainly. Not fixable in the app; closed as known.
- R1.10 Windows installer, and a one-page setup guide for the GPU server and for each PC. **done 2026-12-17.** `npx tauri build` makes `Anukri_0.1.0_x64-setup.exe` (8.3 MB, per user, no administrator rights) and `Anukri_0.1.0_x64_en-US.msi` (10.8 MB). The guide is `docs/setup-guide.md`. Testing the installed build found a bug that dev mode hid: Ollama refused every screen-side call with 403, because the installed app's origin is `http://tauri.localhost`, so no model could be listed or chosen. Fixed by routing those calls through Rust (see R1.9). Not done: running the installer itself on a clean PC; the built app was run from `target\release` on this PC only.
- R1.11 End-to-end check on a long real-looking document: ask, get a cited answer, export to Word. **done 2026-12-18, in the installed build.** `scripts/e2e/r1-long.mjs`, 5/5: the 60-page manual is read; a question typed into the project's box gets the right value (330 bar) with a numbered source that holds it; the source chip shows the file, page and passage; the answer saved as Word holds the value. The save goes through `save_answer`, the command the Save dialog ends in, because a script cannot answer the system dialog.
- R1.12 Images in chat, read by the vision model. **done 2026-12-17, checked in the installed build.** A test picture with known text was pasted into a new chat with `qwen3.8:27b`; the answer gave the gauge name and the reading correctly, and the picture shows in the message.
- R1.13 Video files. **done 2026-12-23: videos and recordings, by their words.** Built in `core/sound.rs` and `core/voice.rs`, agreed with the user.
  Windows takes the sound out of the file, so no `ffmpeg` is needed.
  Speech becomes text with the official `whisper.cpp` b5907 and the Whisper model `large-v3-turbo-q5_0`.
  Both come as a "voice pack" that the app gets once, after the user says yes: 1.3 GB with an NVIDIA card, 583 MB without.
  Every file has a fixed address and SHA-256, and a stopped download goes on where it stopped.
  A 46 minute recording takes under a minute on the RTX 5090 (6 s for the sound, about 40 s for the words).
  A page is a minute, each line has its time, and a source mark plays the sound from that time.
  Checked in the real app: no pack, stop, lost connection, damaged file, removal, silence, noise, a broken file, a file removed while it was read, a dropped file, a picked file, a workspace file.
  **Not done, on purpose:** the picture of a video is not looked at, and videos in a linked folder are left out, because reading a folder of them can take hours.
  **Not tried:** a computer without an NVIDIA card, and videos other than MP4. Which kinds work depends on what Windows can open.
- R1.14 YouTube links, and any other link. **done 2026-12-23.** `core/tools/link.rs`, part of the web switch, so R1.9 still holds. It opens only links the person wrote or a search in the chat found, and only public addresses. A video gives its words with times; without captions it gives the description and says so (this last case was not tried on a real video). YouTube's interface for this is not a promised one and can change.
- R1.15 Scanned PDFs, through `glm-ocr`. **done 2026-12-22**. No rendering was needed: a scanned page is a JPEG inside the PDF. A 2-page test scan was read in 13 s, and a question about it was answered with the right values. Limits: black and white fax scans (CCITT, JBIG2) are refused with a clear message, and only a clean test scan was tried.
- R1.16 Installer code signing. **deferred.** Without it Windows SmartScreen warns on install; your IT may need to allow it. **2026-12-23: Anubhav says no issue for now. Stays deferred.**
- R1.17 Several users at once on one GPU. **partly done 2026-12-17: measured on the local GPU, not yet on the real server.** Three people asking at the same moment on this PC (one 24 GB GPU, `qwen3.8:27b` at a 32K window, Ollama 0.40.21 with default settings): Ollama answered them one after another. Alone, the first word came in 0.8 s and a 200-word answer took 3.9 s. Together, the first words came at 0.9 s, 5 s and 10 s. So the wait grows with each person in line, by the length of each answer ahead. Real answers with documents are longer, so expect longer waits. The setup guide (`docs/setup-guide.md`) says how to raise `OLLAMA_NUM_PARALLEL` if the server has memory to spare. **Still open:** the same measurement on the team's real server.
- R1.18 The embedding model was listed as a chat model and became the default once it was the newest pull, so every message would fail. **fixed 2026-12-10**: models that cannot chat are left out of the list, and a stale choice is replaced. Seen and verified in the app.
- R1.19 A removed or never-sent attachment kept the file's full text in the database. **fixed 2026-12-10**, unit tested and checked in the real database after a restart.
- R1.20 Files attached in a project's "start a chat" box were silently dropped (found on the way, older than R1). **fixed 2026-12-10, checked in the app 2026-12-17**: a text file dropped into the project's start box showed on the new chat's first message, and the model quoted its code word.
- R1.21 A broken PDF showed the parser's raw error. **fixed 2026-12-10**: a plain sentence, seen in the app.
- R1.23 In chat, a code block with no language showed each line as a separate grey pill, tables ignored column alignment, and nested lists were not indented (older than R1, seen while testing R1.5). **fixed 2026-12-10**, seen in the app.
- R1.24 Link a folder to a project, instead of uploading files one by one. **done 2026-12-10** (you chose "before Monday").
  The project's Files tab has "Link a folder"; it reuses the project's existing `workspace_root`.
  Every readable file in the folder and its subfolders is read in place and never written; hidden folders and build folders are skipped.
  New, changed and removed files are picked up when the project opens, when the app starts, and on "Sync now".
  Unlinking forgets what was read and leaves the files alone.
  Limits, by design: no live file watching; at most 3,000 files and 200 MB per file.
  Evidence: `scripts/e2e/r1-folder.mjs` 20/20 in the real app; Rust tests for the sync (add, unchanged, changed, removed).
- R1.25 Better file answers. **done 2026-12-10** (you chose "before Monday").
  Every passage the model sees is numbered, and the model cites it as [n].
  The numbers are saved with the answer; in the chat each [n] is a chip that opens the passage, and a number the model was never given shows as a warning chip.
  New tools: `read_document` (whole pages, or parts for Word and text) and `find_in_documents` (an exact term on every page, in any case).
  Each passage carries its section heading (Word and Markdown headings, sheet names, and numbered headings such as "4.2 Main relief valve" in PDFs), in the prompt and in what is embedded.
  A saved Word, Markdown or PDF answer gets a "Sources" list for the numbers it cites.
  Evidence: in the real app with qwen3.8, every [n] in three answers was a given source; the relief-valve answer cites page 12; the part number was found in all three files that hold it; page 52 was read whole and cited.
  Known limits: PDF headings are found by a heuristic, not from the PDF's bookmarks; the chip shows the passage but does not mark the sentence or open the file at that page (R1.26).
- R1.26 Open the source file at the cited page from a source chip, and mark the cited sentence. **done 2026-12-22**. A PDF opens at the page in Edge. Other files open in their own program.
  Needs a per-file opener permission and a way to pick the sentence; the passage text is enough to check a claim.
- R1.27 The search placed a strong passage that got in on leftover room after weaker ones from other files, so a short prompt would cut it first (found while testing R1.25: the relief-valve page came 8th of 8). **fixed 2026-12-10**: passages are ordered by score after the per-file cap; it now comes 5th. Rust test proven to fail without the fix.
- R1.28 The answer view called a React hook after an early return, which can crash the chat when a message group goes from empty to filled (older than R1, seen in passing). **fixed 2026-12-10**, type checked and seen in the app.
- R1.22 Very long questions: only the first 2,000 characters of the user's message are used as the search query. **known limit, accepted.**
- R1.29 The first question after the app starts can go out with no document passages and no document tools, and the model then says it cannot see the documents. Seen once on 2026-12-10, on a fresh start with a project's linked folder: the same question a minute later had the passages. Most likely the embedding model was still loading in Ollama and the failed search was dropped silently. **fixed 2026-12-17, cause still not reproduced.** Tried on this PC: a cold embedding model loads in about 2 seconds and the search works, so the failure needs Ollama still starting or busy. Now a failed search is tried twice more (after 2 and 4 seconds). If it still fails, the model is told in its prompt that the documents could not be searched this time and that it must say so, not claim it cannot see them; the context report shows the reason as before. When there are no passages because new files are still being read, the model is told that instead. Evidence: a Rust test checks the note reaches the prompt; in the app, files marked "reading" still had their old passages, so a re-read never hides a file, only a brand-new one waits. The failure path itself has not been seen in the app.

### Phase 3
- T3.1 `read_file`, `edit_file`, `run_command` tools. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.2 `core/permission.rs` and the allow-list. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.3 Worktree per run, approve and discard. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.4 Schema checker. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.5 Diff-applies checker. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.6 Tests and typecheck checker with detection. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.7 Retry on failed check. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.
- T3.8 Fix `read_object_*` path traversal. **done 2026-12-19.** See "Phase 3. Tools, checks, and isolation" in section 7 for what was built and how it was checked.

### Phase 4
- T4.1 tree-sitter for Rust and TypeScript. DONE 2026-12-19. Three grammars, not two: TypeScript's own tags query needs JavaScript's to find a plain class or function.
- T4.2 Symbol map build and cache. DONE 2026-12-19. Cold 321 ms, warm 18 ms on this repository.
- T4.3 Register the map as a context source. DONE 2026-12-19. Kind::CodeMap, rendered to the room that is left.
- T4.4 Re-point the graph page at the map. DONE 2026-12-19. An Ideas / Code switch; Phase 5's T5.3 wants both.

### Phase 5
- T5.1 Run view. **done 2026-12-20.** Under every answer: what the run did, how many steps against its cap, and why it stopped. `messages.run_id` (migration 015) ties an answer to its run, so the link is exact rather than guessed from timestamps. A run that wrote no answer is listed at the end of the chat, so it cannot vanish. The step list is fetched only when opened. **Changed 2026-12-22:** a plain one-step answer showed this line only under the pointer. That left an empty gap, so the line is now always shown.
- T5.2 Harness task list. **done 2026-12-20.** `tasks` table (migration 016), one list per chat, in the prompt on every step. One tool, `set_tasks`, which rewrites the whole list: a weak model loses an index between steps, and a list sent in full cannot drift. The person sees the same list above the box and can tick, reword or remove a task. Both sides write through the same validation.
- T5.3 Memory index view on the graph page. **done 2026-12-20.** The page now names its two indexes for what they are: **Memory index** (what the chats have said) and **Code map** (what the project contains). The data behind the memory view is the extracted concept graph, as D5 says.
- T5.4 Kind B dedupe on write. **done 2026-12-20.** `create_graph_node` reduces a label to letters, digits and single spaces and returns the node that is already there instead of adding a second one. The connection is locked for both the look-up and the insert, so nothing slips between them. Deliberately mechanical: it can never merge two nodes a person would call different. "Token budget" and "context budget" still land as two; telling those apart needs the embedding model, which is the upgrade if duplicates persist.
- T5.5 Two-model role split. **partly done 2026-12-20.** Summaries, file summaries and extraction already ran on the helper model; memory compaction too. Added: a chat is named by the helper model after its first answer, instead of being called the first fifty characters of the first message cut mid-word. The setting is now labelled "Helper model" and says what it actually does. **The critic pass is deliberately not built** - see below.

### Phase 6
- T6.1 Choose the new name. **done 2026-12-10**: Anukri (अनुकृ), for a public product.
- T6.2 Rename app, app id, repository, database. **done 2026-12-17.** On 2026-12-10: product name, window title, app id `com.anukri.app`, crate, icons and every visible string. On 2026-12-17: the GitHub repository is now `keiken-shin/anukri` (GitHub redirects the old name), with a new description, and the local remote points at it; the database and data folder moved in T6.5. Old migrations keep their "Verdant" comments on purpose: editing a migration changes its checksum. The local checkout folder is still called `verdant`; renaming it is up to you and changes nothing in the app.
- T6.3 Delete the pipeline editor files. **done 2026-12-16** (`abfc828`).
- T6.4 Rewrite `README.md`. **done 2026-12-10**: rewritten around reading and writing documents, with what is private and what can leave the machine, known limits, setup, and where the data is. Two real screenshots (light and dark) of a cited answer on the test manual, made on a clean data folder; GitHub shows the one that matches the reader's theme. Not yet seen rendered on GitHub.
- T6.5 Database rename migration. **done 2026-12-17.** On the first start, `com.verdant.app` becomes `com.anukri.app` and `verdant.db` becomes `anukri.db`; the write-ahead log is folded in first, so no recent write is lost. It never overwrites a folder that already has a database. With `ANUKRI_DATA_DIR` set, only the file is renamed, so a test folder never receives the real data. Evidence: three Rust tests (the log test fails without the fold); and on this PC the real folder (22 chats, 3 projects, 2 personas) moved, and the app showed all of them. A copy from before the move is in the session scratchpad.
- T6.6 Redesign on shadcn/ui with Anukri's own tokens, and bundled fonts. **done 2026-12-10**, checked with screenshots in the running app.
- T6.7 Light, dark and system themes, with the native title bar following. **done 2026-12-10**, checked in both themes. Old `paper-light` settings become `system`. Accent picker added with you: Neel (default), Peacock, Graphite, each checked in light and dark.
- T6.8 The mark (bindu and shirorekha) chosen with you, in Neel `#33387F`, and the app icons made from it. **done 2026-12-10.** The in-app mark is tinted with a darker shade of the chosen accent (`ada2a6b`).
- T6.9 Run the Phase 1, Phase 2 and R1 e2e scripts against the rebranded app with `ANUKRI_DATA_DIR`. **done 2026-12-18, against the installed build.** phase1 23/23, phase2 22/22, r1-docs 19/19, r1-folder 20/20, r1-export 9/9, r1-long 5/5. To get there the scripts were brought up to date, not the app loosened: they find the installed app (T9.12); they count eleven tools, since `create_file` is always on; a chat with no tools picked now pays only for `create_file`; they use the shadcn popup markers; and the export test downloads a PDF the model made from its card, in place of the old print path. `cleanup.mjs` now clears every `E2E-` tag by default; it used to clear only `E2E-PHASE1`, so phase 2 chats were left behind.
- T6.10 The main bundle is 1.2 MB, and the build warns about chunks over 500 kB. **done 2026-12-17.** It had grown to 1,453 kB. Every page but Projects, the graph side panel and the Settings window now load on first use, and React has its own file. The start-up file is 227 kB, the largest file is the chat page at 480 kB, and the size warning is gone. Checked: all 20 screens of the tour open with no console error. On the way: `vite.config.ts` was never type checked (no tsconfig included it) and had 3 type errors; it now has the Node types and `npm run build` checks it.
- T6.11 Move the remaining hand-made controls to shadcn/ui. **done 2026-12-16** on `feat/anukri-rebrand`: every screen now uses shadcn/ui parts (field, input-group, item, empty, command, popover, dropdown-menu, select, slider, toggle-group, tabs, breadcrumb, sonner and more). No raw `button`, `input`, `select` or `textarea` and no fixed grey or red colors are left outside `components/ui`. `alert()` calls became toasts. Checked with screenshots of 20 screens in light and dark. The tab trigger was patched so a mouse click no longer draws the keyboard focus ring (Radix focuses tabs by script).
- T6.12 Upgrade every npm and Rust dependency and clear the audits. **done 2026-12-16** (`24e8b95`): `npm audit` and `cargo audit` find 0 vulnerabilities.
- T6.13 Replace five Rust crates that `cargo audit` marks unmaintained (warnings, not vulnerabilities). **done 2026-12-23.** `chrono` is gone from the app: its only use was the current time as text, now a small standard-library helper that writes the same format, with tests against known dates. `cargo audit` still lists it, because the lock file keeps it as an unused option of `serde_with` (through Tauri); it is not built. Was still open on 2026-12-17: `ttf-parser` (through `pdf-extract` and `lopdf`, already the newest versions) and `zbus_names`, `zvariant`, `zvariant_derive` (Tauri's Linux code). **2026-12-23:** `zbus_names`, `zvariant` and `zvariant_derive` come only through `tauri-plugin-opener`, so `core/open.rs` took its place and all three are gone. `ttf-parser` is a fixed part of `lopdf` 0.42, which the newest `pdf-extract` (0.12.1) requires, so the app carries a copy of `pdf-extract` in `src-tauri/vendor` that uses `lopdf` 0.48. Old and new gave the same text for 27 PDF files; only 4 of them had text in them. Remove the copy when a release has the same change.
- T6.14 Remove the Sessions and Models pages. **done 2026-12-16**: Recent in the sidebar lists only chats outside projects, grouped by date, and Search covers the rest. Installed models, the default model and the Ollama address are in Settings, Models.
- T6.15 Context window as a slider with fixed stops (4K to 256K) instead of a number field. **done 2026-12-16.**
- T6.16 Persona pictures: 16 abstract pictures made with the local ComfyUI, one picked at random for each new persona (migration 014), changeable in the persona editor. **done 2026-12-16.**
- T6.17 Session previews held the model's `<think>` text. **done 2026-12-16**: the preview now stores the answer only, and Search hides old previews that are only reasoning.

### Phase 7. Adopt the prototype design system

A design pass was made from `docs/design/claude-design-brief.md` and exists as a
working prototype at `Anukri prototype.html`. It is not a skin: it answers
every one of the seven needs listed in section 8 of that brief, and it names
the parts that answer them (`ProofPair`, `GivenAs`, `ReadState`,
`DraftWithVersions`, `MemoryNote`).

What it brings that the app does not have:

- **Three surface levels** instead of one: `--desk` behind, `--sheet` for the
  panels resting on it, `--paper` for document passages. This is what produces
  the rounded, separately padded sections.
- **A marker colour** (`--marker`, highlighter yellow) used for citations, so
  grounding has a look of its own rather than being ordinary text.
- **Paper stays paper in dark mode** (`--paper:#dedad5` on a dark desk), so a
  quoted passage always reads as a quoted passage.
- **Three radii** (tab 3, control 6, panel 10) in place of one flat 8px.
- **A reading typeface for documents** (Source Serif 4) separate from the UI
  typeface (Atkinson Hyperlegible Next, an accessibility face).

Four things conflicted with decisions already made. **Settled with the user on
2026-12-18:**

1. **Accent. Decided: keep ours.** Neel `#33387F`, Peacock and Graphite stay,
   as chosen in T6.7. The prototype's plum is not adopted. Its `--marker`
   yellow is a separate, additional token and does not clash.
2. **Typeface. Open, with the evidence gathered 2026-12-18.** The app runs IBM
   Plex Sans Variable with IBM Plex Mono, both self-hosted through
   `@fontsource`, and has **no document face at all**. A specimen was built on
   real content (the part number `1IO5-l0B`, a manual passage, a figures
   table) and shown in the running browser. What it measured:
   - Plex Sans cannot tell `I` from `l`: both are bare vertical strokes. It
     cannot tell `O` from `0` either.
   - **The cheap fix does not work.** `font-feature-settings: "zero" 1` on the
     bundled variable Plex Sans changed nothing; the zero stayed unslashed.
     This was checked on screen, not assumed.
   - Atkinson Hyperlegible Next separates all of them: `I` has serifs, `l` has
     a tail, `1` has a flag and a base, and the zero is slashed by default.
   - Cost of Atkinson: wider (less text per line), static weights rather than
     variable, a distinctive look, and it drops the Plex family match with the
     brand.
   - For documents, Source Serif 4 read best of the three tried; IBM Plex
     Serif was more cramped and Literata heavier.
   This matters because the users read part numbers and section references in
   maintenance manuals, where misreading `1IO5-l0B` is a correctness failure,
   not a matter of taste.
3. **shadcn/ui. Decided: it stays.** T6.11 is not undone. The prototype is
   adopted *through* the token layer in `src/index.css`, never by replacing
   shadcn parts.
4. **Paper in dark mode. Shown on 2026-12-18**, side by side against a passage
   on the dark sheet; awaiting the user's pick.

Tasks. **Order decided 2026-12-18: foundation first (T7.1, T7.2, T7.3), then
Phase 3, then the screens (T7.4 onward).** Reason: Phase 3 builds three screens
the prototype does not cover (the permission prompt, the diff approval, the run
view). Building them on the old look and redesigning after would build them
twice, and the permission prompt is a safety surface that should be written in
the new plain voice the first time.

- T7.1 Tokens. **done 2026-12-18.** `src/index.css` gained the three surfaces,
  the marker and a wider step between desk and sheet. The step in lightness was
  0.011, which the eye cannot see; it is 0.045 in light and 0.060 in dark.
  `--paper` was first the sheet in light and a warm light grey in dark.
  **Corrected 2026-12-20**, when T7.4 put a real passage on screen: in light
  mode the quotation vanished into the answer, because paper and sheet were
  one shade apart in a tone nobody can see, so only dark kept the promise that
  a quotation always reads as one. Light paper is now a warm cream,
  `oklch(0.968 0.014 85)` against the sheet's `oklch(0.992 0.002 85)`, and the
  quotation carries a hairline border so it has an edge whatever the tokens
  say. Both modes were then looked at in the running app.
  `--radius` moved from 0.5rem to 0.625rem,
  which makes the derived shadcn steps land on 6px for controls and 10px for
  panels, the scale the prototype used, with no new radius names. Neel,
  Peacock and Graphite are untouched, and no shadcn part was replaced.
  Corrected the same day: the sidebar was first given the desk colour, which
  left it as a flat band beside a floating page. It takes `--card` now, like
  the other sheets. See T7.2 for the tones as they stand.
- T7.2 Shell. **done 2026-12-18**, then reworked the same day after a review
  of the running app. The window is now one desk with three sheets on it: the
  sidebar, the page, and the knowledge graph while it is open. Each is
  rounded, bordered and padded away from the next.
  - The brand moved out of the sidebar and into the title bar, so the mark and
    the minimize / maximize / close buttons share one line, as they do in the
    apps this is measured against. "Local · Private" is gone: it said nothing
    the user had asked about and read as filler.
  - The sidebar is shadcn's own `variant="floating"`, which already pads and
    rounds it. Nothing new was written for it. It needs `top-10!` and a height
    of `calc(100svh-2.5rem)`, because shadcn pins it with `fixed inset-y-0
    h-svh` and it would otherwise cover the title bar.
  - The collapse control is one `PanelLeft` icon in the title bar, in place of
    the `PanelLeftClose` / `PanelLeftOpen` pair and the hover-swap on the mark.
  - The graph panel is mounted only while it is open. Closed, it is one
    `PanelRight` button in the title bar, not a 56px strip of empty sheet.
    Its header title truncates instead of wrapping under its own buttons.
  - Tones: in light the desk went to 0.942 and the sheet to 0.992, so the
    sheet is warm off-white rather than stark white, and the border softened
    to 0.918. In dark the desk went to 0.155 and the sheet to 0.205. The step
    is 0.050 in both. A hard border, a shadow and a stark white together made
    a panel look stuck on rather than resting; the tone step carries it now.
  Checked in the running app: Projects and a real chat, light and dark,
  sidebar open and collapsed, graph open and closed.
- T7.3 Typeface. **done 2026-12-18.** Atkinson Hyperlegible Next for the
  interface, Source Serif 4 for quoted passages, IBM Plex Mono kept for code.
  IBM Plex Sans is removed, and so are the four faces tried and rejected
  (Atkinson Mono, IBM Plex Serif, Literata, the older Atkinson). All three are
  self-hosted through `@fontsource`; nothing is fetched from the internet.
- T7.17 (first filed as a second T7.11) Our own iconography, and quiet scrollbars. **done 2026-12-23.** About 75 icons in `components/icons`: thin round lines with one soft filled part. `lucide-react` is removed.
  - **Icons.** `src/components/icons/Panel.tsx` holds the first icon we drew
    ourselves: the panel toggle, as a rounded frame with a solid rounded pane
    inside it. Lucide is sharp and technical, 2px strokes and small radii,
    and next to the rounded sheets it read as a diagram of a layout rather
    than a thing to pick up. The new one is in both title-bar buttons. It
    keeps lucide's contract, a 24x24 box coloured by `currentColor`, so an
    icon can be swapped either way without touching anything around it.
    **Open: the rest of the set.** Every other icon in the app is still
    lucide. Drawing all of them is its own piece of work and should be
    decided on its own, not slipped in here.
  - **Micro-interactions.** At rest the pane inside the panel icon is a thin
    bar against its own side of the frame. Point at the button and it widens
    inward into the full pane over 200ms, its outer edge pinned, so the icon
    acts out what the click is about to do before the click happens. `x`,
    `width` and `rx` are geometry
    properties on an SVG shape, so they are ordinary CSS properties and
    transition like any other; the two shapes and the timing live together in
    `index.css` under `.panel-icon-pane`, which drops the transition under
    `prefers-reduced-motion`.
    **Corrected 2026-12-19.** The first version tied the shape to whether the
    panel was open, so the icon changed on click. That was a misreading of
    the recording Anubhav shared: it shows a resting state and a hover state,
    and the movement belongs to the pointer arriving, not to the panel's
    state. The movement is driven by `.panel-btn:hover` now, which is also
    why it lives in CSS rather than in the component. Anubhav then moved the
    resting bar from the middle of the frame to its own side, so the icon
    says which panel it belongs to even before you reach for it; the pane
    now only fattens, it does not travel.
  - **The hover chip.** The title-bar buttons take the same lift a sidebar
    row gets when you point at it (`--sidebar-accent`, `rounded-md`, 32px),
    so a control in the title bar answers the pointer the way every other
    control in the app does. They used an ad-hoc `foreground/6%` wash before.
  - **Scrollbars.** The bar is always visible, quiet rather than hidden, with
    a small chevron at each end. It says how long the list is and where you
    are in it, and a bar that appears only once you reach for it cannot
    answer either question before you reach.
    **Changed 2026-12-19**, after a first version that hid the bar until the
    pointer was on the section. That version worked, and was wrong: Anubhav
    asked for the bar to stay. `useQuietScrollbars` and the `sb-live` class
    are deleted. The engine findings below were paid for and are kept,
    because the next person to try a hover-driven scrollbar here will hit
    every one of them.
  - **Engine findings.** Measured in the running app on 2026-12-19, in
    WebView2:
    - A bare `::-webkit-scrollbar-*` rule works.
    - A **class**-scoped rule works: `.x::-webkit-scrollbar-thumb` applies,
      and swapping the class repaints the bar.
    - An **attribute**-scoped rule never matches, not even with
      `!important`: `[data-slot="sidebar-content"]::-webkit-scrollbar-thumb`
      does nothing at all.
    - **`:hover` never reaches a scrollbar part.**
      `.x:hover::-webkit-scrollbar-thumb` silently does nothing, so the
      CSS-only version of this feature cannot work here. The first attempt
      used `*:hover::-webkit-scrollbar-thumb`, which looks right and is
      worse than useless: the universal selector makes every bar visible all
      the time, so it reads as working until you move the mouse away.
      The way through, if a hover-driven scrollbar is ever wanted again, is
      a class put on the hovered section from script; a class change forces
      the element's style to be computed again, and the bar repaints.
  - `transform` is not applied to a scrollbar part either, so the two
    chevrons are two drawings rather than one rotated.
  - `scrollbar-width` must stay unset anywhere in the app: set to anything
    but `auto`, Chromium drops every `::-webkit-scrollbar-*` rule.
  - Also removed `.custom-scrollbar`, used twice in `MessageBubbles.tsx` and
    defined nowhere.
  - **The two sheets are the same colour.** Asked on 2026-12-19 whether the
    sidebar and the page were on different tints. Measured, both in the
    running app and in the screenshot behind the question: both are painted
    `oklch(0.205 0.012 262)`, and on screen they land one level apart in one
    channel (`#15171C` against `#14171C`), which is below what an eye can
    see. The sidebar reads lighter because it is a narrow strip with the dark
    desk on both sides of it and is full of text, while the page is wide and
    mostly empty. Nothing was changed. If they should also *look* the same,
    the lever is the contrast around them, not their own colour.
  Checked in the running app, light and dark: the bar reads the same with the
  pointer on a section and away, and the icon's pane was caught part-way
  through its move rather than only in its two end states.
- T7.4 `ProofPair`. **done 2026-12-20.** Answers need 1 of the brief: the
  reader could not see a claim and the passage behind it at the same time.
  The pieces were nearly all there already and the last one was missing: the
  passages have been saved with every answer since migration 013, and
  `Citations.tsx` already turned each `[n]` into a chip. But the chip opened a
  **popover**, which covers the answer, so reading the proof hid the claim it
  was proving - the need, unmet, by one component choice.
  `src/components/chat/ProofPanel.tsx` is a sheet beside the page instead,
  in the slot the graph panel uses; `uiStore` never opens both, because two
  sheets would squeeze the answer, the one thing that must stay in view. The
  open claim is marked in `--marker`, every place it is cited, and stepping
  scrolls it back on screen. J and K step between claims, with the arrows for
  anyone who does not know them, and Esc closes. The keys are ignored while
  the reader is typing - checked, because a panel that eats letters from the
  chat box would be worse than no panel.
- T7.7 The "a source the model never had" warning. **It was already built**,
  and the plan said "proposed" because nobody looked. `CitationChip` has shown
  an unknown `[n]` as `n?` in warning colours, with "the model wrote source n,
  but it was never given a source n", since the citation work. Seen on screen
  2026-12-20. **The other half is still missing**: the comments in
  `core/docs.rs` say "the app checks each [n] in the answer against it", and
  nothing in Rust does. The check is the chip, at the moment of drawing. That
  is enough for a reader and not enough for anything else, such as refusing to
  save an answer with an invented source. Carried as T9.22.
- T7.5 `GivenAs`. **done 2026-12-20.** Need 4 of the brief: the four ways a
  document is given to the model were not explained. The words already
  existed, as `MODE_HELP` - passed to each menu item as a `title`, which is a
  tooltip: it needs a hover and a wait, it never appears for a keyboard, and
  nobody reads it when choosing. The four explanations are on the page now,
  under their labels, in the menu where the choice is made, and cost nothing
  while the menu is shut. The closed button shows the label alone, so the
  explanations do not have to squeeze into a 9rem control.
  **One real bug came out of this and was fixed.** Two-line items broke
  Radix's default `position="item-aligned"`, which lays the chosen item over
  the trigger: the sums put the whole menu at left 0, top 800 in an 800px-tall
  window - entirely off screen. `position="popper"` anchors it to the trigger
  instead. Measured open at left 677, top 443, right edge flush with the
  trigger's, nothing clipped. It would have been easy to miss: the menu had
  the right words in the DOM the whole time, and no error anywhere.
- T7.6 `ReadState`. **done 2026-12-20.** Need 7 of the brief: the reader could
  not tell when a document had finished being read and was ready. The three
  states have been in the database since R1 and both lists already drew them,
  but a ready document said only "5 pages", and a page count does not answer
  "can I ask about this yet?". It says "Ready to ask about" now, with a tick,
  next to the pages and the size. One component,
  `src/components/documents/ReadState.tsx`, for both the work-area list and
  the linked-folder list, because the words must not drift apart: the same
  file in two places is one thing to the person reading it.
  Checked in the running app with a folder holding two readable files and a
  file that is not really a PDF: "Ready to ask about · about 1 page" against
  "This PDF could not be read. It may be damaged, locked with a password, or
  not really a PDF. Try again".
  Looked for and **not** found: a half-ready state. `store` sets `ready` only
  after reading and embedding, in one transaction, so `ready` means ready.
  There is one way to make a `ready` document unsearchable - the search
  filters on `d.embed_model`, so changing the embedding model would orphan
  every document silently - but the `embedding_model` setting is read and
  never written by any screen, so it cannot happen through the app today. Not
  built on, because the state cannot occur.
- T7.8 Make Save as Word easy to find. **done 2026-12-21.** Need 6 of the
  brief: saving as Word is the team's main output and was hard to notice.
  The only way in was a download icon with no label under each answer, and
  that row is hidden until the pointer is over the answer.
  - The chat header now has a labelled **Save as Word** button, always on
    screen, for the latest answer. One click goes straight to the Save
    window. The arrow beside it holds Markdown and PDF. This is the split
    button from the prototype.
  - **Ctrl S** does the same. The shortcut is shown only in the header's
    menu, because under an older answer Ctrl S would save a different one.
  - Each format says what it is for, under its name ("Real headings, lists
    and tables you can edit"). When the answer cites sources, the menu says
    how many will be listed at the end of the file.
  - The saved message has **Open in Word** (or Open file) and **Show in
    folder**, and stays 10 seconds; at the default 4 it was gone before it
    could be read. A new Rust command, `open_saved_file`, opens only `.docx`,
    `.md` and `.pdf`, so the page can never ask it to start a program.
  - The suggested file name is the answer's heading, else the chat title. An
    answer that is all code was named after its fence, such as `html.docx`.
  - One Save window at a time: a second Ctrl S while one is open does nothing.
  - **Found on the way and fixed:** every Word file we wrote opened as
    "t4.docx - Compatibility Mode - Word", because the file had no settings
    part, so Word took it for an old file. It now carries
    `compatibilityMode` 15. Test: `word_opens_it_as_a_current_document_not_in_compatibility_mode`.
  Checked in the running app, end to end: the real button and Ctrl S opened
  the real Save window, the file was written and is a valid Word file, Open in
  Word started Word with the file, and its title bar no longer says
  Compatibility Mode. Looked at in dark and light. Not checked: a chat whose
  answer has sources, because no chat in the database has one. The source
  count was checked against the real `withSourceList` output instead.
- T7.9 The context budget in plain words ("kept free for the answer"). Need 5. **done 2026-12-21.**
  Need 5 of the brief: a new user did not understand the model memory figure (a ring and "4%" in the chat header).
  - It now counts in **pages**, about 500 tokens each, as the prototype's room meter does. The chip sits beside the send button, as in the prototype: a thin bar split by part, and "47 pages left".
  - Clicking it opens the room panel: the pages left in large type, "The model can hold 66 pages at once. 28% is in use.", the bar, **What the model was given** (tools, instructions and persona, memory and plan, drafts, this conversation, documents and files, and "Kept free for the answer", hatched), **What was left out, and why**, and a **Nearly full** note at 85%.
  - The numbers are the assembler's own report, turned into pages by `src/components/chat/room.ts`. Check: `node scripts/checks/room.check.ts`.
  Checked in the running app with the real model: a one-question chat showed 47 pages left, 66 in all, 28% in use, and the panel's numbers add up. Looked at in dark and light.
  **Not checked in the app:** the "Nearly full" note and the "left out" list, because no chat had a report that full. Their logic is covered by the check.
  **Not built:** the prototype's "Shorten older messages" button on the Nearly full note. Nothing in the app shortens a conversation on request yet.
- T7.10 `DraftWithVersions`: a long piece as its own document, with versions. **done 2026-12-21.**
  Design: `docs/superpowers/specs/2026-12-21-drafts-design.md`. Plan: `docs/superpowers/plans/2026-12-21-drafts.md`. Branch `feat/drafts`.
  - A **draft** is a longer thing the model writes for the person: a document or a code file. One system serves both kinds; what differs per kind is one table (`src/components/drafts/kinds.ts`, `KINDS` in `core/drafts.rs`).
  - Drafts live in the database (migration 017: `drafts`, `draft_versions`, `draft_links`). Every change is a new version, with a one-line change note and who made it.
  - The model has two tools, always on: `write_draft` (new draft, or a whole new text) and `edit_draft` (exact-text edits, all or nothing). They replace `create_file`, the Canvas switch and its prompt.
  - The model is shown the chat's drafts and the whole text of the open one, read again before every step.
  - The draft opens beside the chat, in the same slot as the proof and graph panels. It has a version menu, "Show what changed" (by word for writing, by line for code), "Go back to this one", Save (Word, PDF, Markdown for documents; the file itself for code), Preview for HTML, and Fill the page. Ctrl S saves the open draft.
  - The **Drafts** page lists every draft, apart from chats: search by title, filter by kind and project, open one, take it into a new chat, delete it. "Add a draft" in the chat's + menu brings one into a chat.
  - Deleting a chat keeps its drafts. A forked chat uses the same drafts.
  - **Found on the way and fixed:**
    - The model believed the chat over the draft. After the person went back to version 1, the real model answered "20 minutes" twice, though the text it was shown said 10-15. The drafts section now names each draft's last change, and when the person made it, a note goes at the end of the person's latest message, in the prompt only. Then it answered 10-15. Test: `a_change_the_person_made_is_named_in_the_last_message`.
    - See T9.27: the prompt was built once per run, so the model saw its own edit as missing and made it twice.
    - Draft headings were near-white on the paper in dark mode. A new `on-paper` style gives everything on the paper the paper's colors.
  Checked in the running app with the real model (qwen3.8:27b): a document made, changed with one exact edit, compared, sent back to version 1, and asked about; an HTML page made, changed twice, compared line by line, sent back to version 1, shown in Preview, and saved through `save_text` (722 bytes, version 1's text); both survived app restarts; a fork used the same draft; the library listed, searched and filtered; a draft used in a new chat got one new version there; deleting the origin chat kept the draft with all 7 versions; deleting a draft showed the exact warning and closed its open panel. Looked at in light and dark. `cargo test` 281 passed, clippy, tsc and the build clean.
  **Not checked:** clicking through the real Save window for a draft, because the user was working in the app at the time. The same save code opened the real Save window in T7.8.
- T7.11 **Edit a draft by hand.** Type in the draft beside the chat; each save is a version made by "you". **done 2026-12-22**. Unsaved text is kept, and Ctrl S makes a version. Checked in the app.
- T7.12 **Aim a request at one part of a draft.** Click a section, then ask; the model is told which part. **done 2026-12-22**. Select words in the draft and press "Ask about this part". Checked in the app with the real model.
- T7.13 **Drafts in Search.** Search finds text inside drafts, not only their titles. **done 2026-12-22**. Checked in the app.
- T7.14 **A drafts list on the project page.** The library can already filter by project; the project page has no list of its own. **done 2026-12-22**. Checked in the app.
- T7.15 **Old file cards as drafts.** Answers from before T7.10 still show their `create_file` cards, and old Canvas code shows as a plain code block. Converting them is optional. **Not done, on purpose for now.** **Closed 2026-12-23, not needed:** the user's data has no `create_file` cards, so there is nothing to convert.
- T7.16 **"Show what changed" shows a document as plain text with marks**, not as formatted text. Marks inside formatted headings and lists would split them. It reads, but it is plainer than the draft. **done 2026-12-22**. The formatted text is shown: a changed paragraph by word, and a list by item. Checked in the app.

Not covered by the prototype, and so still to be designed when Phase 3 builds
them: the permission prompt, the diff approval, and the run view. The brief
puts these in its section 9, "design only as a second pass".

### Phase 8. Workspaces, memory and the graph (asked 2026-12-23)

Design approved 2026-12-23 and built the same day on the branch `feat/workspaces`. Checked in the real app on a copy of the data.

- T8.1 Memory is written three ways: the person writes it, the person asks for it, and the app saves it by itself after an answer. **done 2026-12-23.** `core/learn.rs`. Each automatic note is shown under its answer with Undo, also when the model wrote it with its own tool. "Remember this" always saves: when the model finds no note, the start of the message goes in. Passwords and keys are refused.
- T8.2 A workspace is shared or isolated, asked when it is created and changeable later. **done 2026-12-23.** Checked: a note and four ideas made in an isolated workspace were in no shared place, appeared when it was set to shared, and left again when it was set back. When an isolated workspace is deleted its chats stay and are not isolated any more; the question before it says so.
- T8.3 The graph fills itself: rules find the nodes and links, then the model checks them and fixes, adds or removes. **done 2026-12-23.** `core/graph.rs`. "Read them" on the Graph page does the same for older chats.
- T8.4 The graph follows the same shared or isolated choice as memory. **done 2026-12-23.**
- T8.5 The chat uses the graph. **done 2026-12-23.** Only the parts that fit the question. Checked: a new chat knew what was picked in another one, and the page meter shows "links from earlier chats".
- T8.6 Older messages that no longer fit are summarized, not dropped. **done 2026-12-23.** `core/recap.rs`. Checked with a window of 8,192 tokens: a code word from the first message was still known after it had left the window.
- T8.7 Projects become Workspaces, in name and in layout. **done 2026-12-23.** Three tabs: Chats, Sources, Knowledge. Settings are behind one button. Timeline is gone. The code and the database still say `project`.
- T8.8 One layout for every main page: no small label above the title, one width, one left edge, one place for notes. **done 2026-12-23.** `components/common/Page.tsx`. In a chat, the plan, questions and changes stack in one column above the box.

- T8.9 Memory is called Notes on the screen, and the words are warmer. **done 2026-12-23.** The page is Notes, with "About you", "About this workspace" and "Everything else" under it. "Remember this" stays as the button, because it is what a person says; the answer is "Noted". The text talks to "you", and Anukri does the work, not "the app" or "the model". Errors stay plain. The code, the database and the tool names still say `memory`.
- T8.10 One menu for a chat and one for a workspace, the same in every place. **done 2026-12-23.**
  A chat: pin, rename, fork, move to a workspace, archive, delete.
  A workspace: new chat here, pin, rename, settings, archive, delete.
  The menu opens under its three dots, and a right-click on the row opens it too.
  Moving a chat out of an isolated workspace asks first.
  The Archive page shows what was put away; it is in the side bar only when it holds something, and a new message takes a chat out of it (migration 020).
- T8.11 Alerts can be closed, and "Noted" has "View notes". **done 2026-12-23.** It opens the notes in the chat, and from there the Notes page. An alert stands at the top right, under a page's own buttons, and several of them stack (moved there 2026-12-23, asked by the user).
- T8.12 The start screen does not explain the app again to someone who has chats, and has no bar above its title. **done 2026-12-23.** Double labels are gone from Settings.
- T8.13 The start screen offers the last chats and drafts to go on with. **done 2026-12-23.** `ChatWelcome.tsx`. The newest four, chats and drafts together, without what is archived. The four ways to begin are now short buttons.
- T8.14 Choose several chats at once, to archive, move or delete them. **done 2026-12-23.** `ChosenBar.tsx`, `useChoose.ts`, `useChatActions.ts`. Ctrl+click or "Select" in a chat's menu starts it, Shift+click takes a range, Esc ends it. It works in the side bar, in a workspace and in the Archive. One chat and many chats go through the same code, so moving many out of an isolated workspace asks first too.
- T8.15 The words in the full graph are too small to read before you zoom in. **done 2026-12-23.** `ReadableGraph.tsx`, `utils/labels.ts`. Words keep their size on the screen. Far away, the ideas with the most links keep their names, and the others are dots that show their name under the pointer or when you come closer. The code map uses the same.
- T8.16 The Drafts page is a grid of small previews, and a page draft opens as it looks, not as code. **done 2026-12-23.** `DraftThumb.tsx`. A document, code and an HTML page each show their real first lines. The small pages run with no network, in an origin of their own (`canvas-thumb`), so one that never stops cannot blank the draft that is open. It can still blank the other small pages until it is deleted.
- T8.17 The steps of an answer are easy to tell apart. **done 2026-12-23.** `Steps.tsx`. Closed, one line says what was done and how long it took. Open, each action is a row with its own sign, what it looked for and what it found; thoughts are small and quiet between them. The record of the run is the last step. A run that failed or stopped early still says so under its answer.
- T8.18 The side bar, the source panel, the draft panel and the graph panel can be made wider or narrower. **done 2026-12-23.** `SidePanel.tsx`, `ResizeHandle.tsx`, `panelStore.ts`. Drag the edge, or use the arrow keys on it. A double-click gives the first width back. The app remembers each width. The side bar never takes more than 30% of the window.
- T8.19 Notes are a list, not one box of text. **done 2026-12-23.** `NoteList.tsx`. Click a note to change it, X deletes it with Undo, and a note that Anukri took says when and in which chat. A note saved with "Remember this" does not say where it came from, because that is not recorded.
- T8.20 Talk instead of type. **done 2026-12-23.** `core/dictate.rs`, `dictationStore.ts`, `Dictation.tsx`.
  The microphone button in the chat box, or Ctrl M, opens the microphone.
  Settings, under Voice, has the choice of microphone; the first choice is the one Windows uses, and that one also takes over when the chosen one is not connected.
  With an NVIDIA card the words show about each second while you talk.
  They can still change: at the end all of it is read once more, with what comes before and after each word.
  Without such a card the words come only at the end, because the processor needs 10 seconds for 8 seconds of sound.
  Enter or the tick writes the words at the cursor, and Esc throws them away.
  The words are never sent by themselves.
  It uses the voice pack of R1.13, so all of it stays on this computer, and the sound is deleted when the words are written.
  A quiet room gives "heard no words", because the speech model writes "Thank you." for silence.
  Leaving the chat closes the microphone, and the words land in the chat they were said in.
  Checked in the real app with a recording in place of the microphone (`ANUKRI_MIC_FROM`, debug builds only): no pack, done, cancel, room noise, leaving the chat, a page reload, removal of the pack while talking, 30 seconds of words that come in live, Esc and another chat while they come in.
  The real microphones were listed, and opened for half a second each by a test, and heard.
  **Not tried:** a person who speaks into the real microphone, and speech in a language other than English.
  It stops by itself after 10 minutes.
- T8.21 Settings in a clear order, with a search. **done 2026-12-23.** `components/settings/`, one file for each part.
  You: Appearance, Chat, Personas. Anukri: Models, Voice. App: Privacy and data, Shortcuts.
  The search is at the top of the side menu and knows other words for a setting, so "dark" finds Theme.
  Enter opens the setting, lights it for a moment, and puts the keyboard on it.
  Ctrl comma opens Settings.
  The rows and the search read one list, `settings.ts`, and `settings.check.ts` fails when a setting in that list is not on screen.
  New: the language you speak, a button that opens the data folder, and the list of what leaves this computer.
  Leaving a persona that is not saved asks first: by the search, the menu, the back arrow, Esc or X. Before, the menu threw the changes away without a word.
- T8.22 A start page of your own. **done 2026-12-23.** `ChatWelcome.tsx`, `startPage.ts`, `StartPanel.tsx`.
  The greeting changes each time the page opens, fits the hour, and is never the same twice in a row.
  It uses the name or nickname the person gave. The page asks for it once, and an X ends the question for good.
  The name is stored on this computer and used only in the greeting; it is not sent to the model.
  A small button on the page, and Settings under Start page, choose what shows: ways to begin, recent chats, recent drafts, workspaces.
  Workspaces are off at first, because the side bar shows them already.
  Decided by the user 2026-12-23: people do not write their own greetings. Anukri brings them.
  **Not done, on purpose:** own words for the "ways to begin" buttons, and a different order of the parts.
- T8.23 A first start: the logo draws itself, then a short setup with painted art. **done 2026-12-23: the film, picked by the user, is in the app.**
  Built as `src/components/welcome/`: `cat.ts` (the line and its poses), `film.ts` (camera, landscape, scenes), `pages.tsx` (the five pages), `Welcome.tsx` (puts them over the app).
  Every choice is a real setting: the name, theme and accent, default model, notes, and the voice pack.
  It shows by itself only when there are no chats and no workspaces (`first_start_done`), and Settings, About Anukri, plays it again.
  New with it: `core/models.rs` gets a model through Ollama, with progress and stop, from a short list by graphics memory (20 GB: `qwen3.8:27b`, 8 GB: `qwen3.5:9b`, less: `qwen3.5:4b`), and the search model.
  Settings, Models, uses the same button, so nobody needs a terminal.
  The title bar has the drawn name, and the open eye of the logo blinks.
  Tested as a new user, as an existing user, without Ollama, with a pretend Ollama (failed, stopped, done) and a pretend voice server, by night, at 900 x 600, and with less motion.
  Not tested: a real model download, a real voice pack download from this page, and the two smaller models' answers.
  Asked for by the user, because a new install lands on the chat page with no help.
  Steps: name, look (theme and accent), the model (with help when Ollama or a model is missing), notes and voice, a greeting.
  Two looks were shown as a clickable sample: "Five strokes" (each step paints one brush stroke) and "The quiet dawn" (a painted horizon that moves up until the dot of the logo stands over the water).
  The user then asked for more logo animations. Eight were shown the same day, six for the opening and two that repeat while the app waits. The user likes the one with the brush stroke.
  The animation is decided: the brush writes the one-line cat, it sleeps, opens one eye, and blinks while the app waits.
  The sample has the cat in both looks since 2026-12-23. In "The quiet dawn" the white horizon of the painting becomes the book, and the cat is written on it at the end. The look itself is still for the user to choose.
  The user then asked for more: flat strokes, a cinematic feel, the eyes above the title, and a cat to play with.
  Third sample, 2026-12-23 (`anukri-first-start-film.html`, next to the repo): one film. The cat is the brush. It wakes from the eyes above the title, jumps down and runs to the next page, and the camera follows. Each page adds to one landscape: ground and sky, hills, shore, a small home, the sun (or the moon in dark). On "Begin" it leaps into the title bar and is the eyes logo again.
  Play: its eyes follow the pointer, a double click wakes it or calls it back, it follows, pounces, purrs when stroked, and sleeps. It never stands on the buttons.
  Tested at 866x876, 900x600, 1280x800 and 1920x1000, light and dark, with fast clicks, Back, Skip, and reduced motion. Waits for the user before it goes into the app.
  The user liked it a lot and asked for two changes, both done in the sample: the open eye of the logo in the title bar blinks after the jump, and the name under the cat no longer uses the app font.
  The name is a drawing in the line of the cat (`docs/design/logo/anukri-name.svg`), round like Fredoka, which the user suggested. So the app needs no extra font. When this is built, the title bar uses the drawn name and the blink too.
- T8.24 The meaning of the name in the README and in the app. **done 2026-12-23.**
  The README has its own part for it, with the two halves of the word, our reading, and what the Monier-Williams dictionary says, "to imitate" included.
  Settings has a new page, About Anukri, with the same in short, and the version, which the app now reads from its own build.
  The logo has its place there too since T8.25.
- T8.25 Explore the logo from the meaning of the name. **done 2026-12-23: the one-line cat, picked by the user.**
  Asked for by the user: the current mark is good, but new and original ideas come first, and the brush stroke animation is not the basis for them.
  Thirty-two ideas, six of them drawn; the research and the drawings are in `docs/design/logo/`.
  The user took none of the six. They were too plain and had no soul. The user also never asked for an Indian look.
  Direction from the user: the logo tells the story of the brand, and what made it what it is.
  The story, from the user's own words of 2026-11-23: Letta AI had a good desktop app for local models, then moved to the cloud, so the user made one that stays.
  Round 2 told it with detailed prints, which the user liked but found too busy. They were cut down to three marks of two or three shapes, in `docs/design/logo/round-2/`: a wren that stayed and sits on the line you read, a cat on your book with one eye open, and a snail as one line that becomes a house.
  The user leans to the cat. The bird is out, because another app of the user already has a bird too.
  The cat was then tested with the brush animation in two ways: painted (`cat.svg`), and as one line that is the book and becomes the cat (`cat-line.svg`). Both work.
  The user asked for eyes that are brush marks too, so they are now two presses of the brush. The animation has six parts: the book, the back, the ears, asleep, one eye opens, the name; then it blinks while the app waits.
  Up to 32 px only the eyes are left, an idea of the user: they stay clear where the whole cat closes up, they keep the dot and the dash of the old mark, and a dot and a dash is the letter A in Morse code.
  Built: the eyes in the title bar and the browser tab, the cat on the About page and in the README, and all app icons.
  `npm run logo` makes the icons from two drawings, and `logo.check.ts` keeps the drawings in the app and the files the same.
  Still open: a trademark check before a public release.
  The proposal of round 1 was "Alongside": a full round, and a line that bends to its shape and stands beside it, which together make the letter a.
  Still to do before a public release with a new mark: a proper trademark search, and asking about ten people what they see.
  When a mark is picked: the mark in the app, the app icons, the browser tab icon, the README and its screenshots change with it.
- T8.26 A quiet new chat page, with the cat. **done 2026-12-23.** `ChatWelcome.tsx`, `BoxCat.tsx`.
  The greeting and the message box stand in the middle, and the cat of the first start sits on the box.
  It looks at what you write or point at, lies down when nothing happens, purrs when you click it, and runs to the other end when you double-click it.
  Only the greeting, the box and the cat are there at first. Ways to begin, recent chats, recent drafts and workspaces can be added, and the cat can be turned off.
  A choice that a person made before stays.
- T8.27 An incognito chat. **done 2026-12-23.** The button is at the top right of the new chat page.
  The lights go out in the whole app, the cat closes both eyes, and the box has a dashed line.
  The chat is in no list, no search, no notes and no graph, and the model does not get the notes or the graph. The model is told so, or it answered "noted" to a person it would not remember.
  It gets no tools that leave something behind: no notes and no drafts. It cannot be forked.
  It is deleted with its files when it ends, when the app closes, and at the next start after a crash. While it is there, the side bar has a way back to it.
  Its words are written over in the database file, and the log of the database is emptied. Tested with a word that is easy to find: none was left after "End chat", after closing in the middle of an answer, and after a crash and a new start.
  The words that are typed and not sent are not kept either.
  **Known limit:** while the chat is open, it is on the disk like any other. With the web on, the search words still leave this computer. A file that the person saves stays.
- T8.28 Small changes to the side bar and Settings. **done 2026-12-23.**
  The side bar shows 12 chats outside workspaces, and "Show more" adds 12 more each time. The chat on the page is always in the list.
  Settings has a new first part, "About you", with the name and the notes about you.
  The name in its own letters uses Baloo 2, which is round like the drawn name. It is in the app only for that word (58 KB).

### Carried bugs, not yet scheduled
- T9.1 Tools toggled before the first message are ignored. **fixed 2026-12-17.** Cause: a chat box with no chat yet keeps its switches under an empty id, and the first message creates the chat under a new id, so the switches were looked up under the wrong key. They now move to the new chat when it is created. Checked in the app: Web search switched on in a new chat, and the model searched on the first message.
- T9.2 Regenerate after a tool call does nothing. **fixed 2026-12-17.** Reproduced in the app: after a tool call the answer's parent is the tool result, and "Answer again" only looked one step up for the question, so it stopped silently. It now walks up to the question. Checked: a second answer appeared ("2 / 2"), and it called the tool again.
- T9.3 File "Summarize" fails on a provider id mismatch. **fixed in Phase 2, checked in the app 2026-12-17**: a correct summary appeared under the file. One more fix on the way: it fell back to `localhost` for the Ollama address, where the chat uses the provider's address, so on a team setup with a separate GPU server it would miss; it now uses the same address as the chat.
- T9.4 Ordered list numbering and font ligatures render wrong. **done 2026-12-22.** A list that starts at 4 shows 4. The code font joins no letters: `=>` and `!==` were looked at in the app.
- T9.5 Pipelines page double sidebar. deferred, the page is being hidden.
- T9.6 Clean the stale 7.5 GB `src-tauri/target`. **done 2026-12-17**: it had grown to 22.3 GB in the main checkout; `cargo clean` removed it. It is only a build cache and the next build makes it again.
- T9.7 The chat header leaves a wide gap between the chat title and the model name, because the hidden rename and delete buttons still take up space. **done 2026-12-16** with T6.11: the header is now a breadcrumb with a menu for rename and delete, and the model sits right after the title. Seen in the light and dark screenshots.

- T9.8 Web search returned "no results" again and again. **fixed 2026-12-17.** Reproduced: after three quick searches DuckDuckGo answers with status 202 and a bot check page, which the tool read as an empty result, so the model kept searching and kept the block on. Now the block is reported plainly, and no search is sent for 5 minutes. Checked in the app: one search, then a clear "unavailable for about 5 minutes" answer. The app does not try to get past the bot check. A dependable search needs a search service; see section 13.
- T9.9 A long linked-folder path was cut with no "..." (the title is a flex box, where an ellipsis never shows). **fixed 2026-12-17**, seen in the app.
- T9.10 The Projects page still said "sessions" after Sessions were removed. **fixed 2026-12-17**: "chats".
- T9.14 **Nothing turns on the debugging port the e2e scripts need.** Found
  2026-12-18. `scripts/e2e/*.mjs` all connect to `127.0.0.1:9223`, but
  `--remote-debugging-port` is not in `additionalBrowserArgs` in either
  `tauri.conf.json` or `tauri.windows.conf.json` (R1.9 rewrote those args to
  quiet WebView2), and no script, document or npm script sets it. Started
  plainly, the app has no debugging port and every e2e script fails to connect.
  The way through, used on 2026-12-18, is to set
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223` in the
  environment before starting the app; WebView2 reads it and Tauri's own args
  are kept. **done 2026-12-22**: `npm run app:debug` starts the app with the port, and the shipped app has no port. Before: It should either be written into the e2e section of
  the testing notes or given an npm script, so the checks do not depend on
  somebody remembering. Leaving the port in the shipped config is the wrong
  fix: it would open a debugging port on every user's machine.
- T9.15 **A scratch copy nobody answers is kept forever.** Found 2026-12-19
  while testing Phase 3. A run that changes nothing now discards its own
  worktree, and applying or throwing away removes it. But a run whose diff is
  simply never answered keeps its worktree and its entry in the person's
  `git worktree list` indefinitely. That is correct while the diff is waiting:
  the alternative is throwing away work the person has not looked at. What is
  missing is housekeeping for the person who never answers. **done 2026-12-22**: changes that nobody answers are kept 30 days, then removed. Before:
  Decide the rule first - by age, by count, or on the next run for the same
  chat - rather than guessing one now.
- T9.16 **The code map has no relevance ranking.** Found 2026-12-19 while
  testing Phase 4. Every file is treated alike, so when the map does not fit,
  which files keep their definitions is decided by path order and nothing
  else. On this repository the whole map fits and the model answers in one
  step. On a repository twice the size, the file the question is about may be
  the one trimmed to a bare name, and the model would quietly fall back to
  searching. **done 2026-12-22**: when the map does not fit, files that share words with the question keep their definitions first. Tested in Rust, not measured on a large repository. Before: Ranking needs the question, which is the two-model
  split in Phase 5. Measure on a larger repository first.
- T9.17 **References between symbols are not collected.** The Phase 4 plan
  said "symbols, definitions, references, and imports". Definitions and
  imports are built and proven; references are not. `grep_files` already
  answers "who calls this", and a reference graph that is right most of the
  time would be worse than none, because a wrong edge is a false claim about
  the person's own code. **Not done, on purpose.** Looked at again 2026-12-22, with the same answer.
- T9.18 **Only two of D4's three checkers run on their own.** Found 2026-12-20
  while reading `checks.rs` for Phase 5's run view. Ollama's `tools` field
  constrains every tool call, and `git apply --check` gates a diff before it is
  written. The third, the project's own tests and typecheck, is detected from
  `package.json` and `Cargo.toml` and then only **put in the prompt**: the
  model is told to run it with `run_command`, and nothing makes it. So there
  are no check results for the run view to show. The Phase 3 commit message
  said all three ran; that line was corrected before the commit was pushed.
  Running them after each approved change, and recording the result on the run,
  is the work. **done 2026-12-22**. After Apply, the project's own typecheck and tests run in the project, and the result is saved on the run and shown under the answer. Checked in the app with a real `npm test`.
- T9.19 **`fork_session` dropped two columns in silence.** Found 2026-12-20
  while adding `messages.run_id`. The fork copied nine of the eleven columns a
  message has: `sources` had been missing since migration 013, so a forked
  answer lost its citations, and `run_id` would have been lost the same way.
  **Fixed 2026-12-20**, and a test now holds the list of copied columns against
  the real table, so the next new column cannot be forgotten quietly. Proved by
  removing `sources` from the list and watching the test fail with the right
  message.
- T9.24 **A document sent whole had no source number, so citing it was read as
  an invented source. Found and fixed 2026-12-20.**
  Found by a real run, once the model server came back. The answer was right
  and cited `[1]` and `[2]`; only one source was saved, so `[2]` drew as `2?`,
  "the model was never given a source 2". It had been given it. A project file
  in "Whole file" or "Summary" mode went into the prompt through
  `ledger::project_files_for_session`, which returned name-and-body pairs and
  never called `Sources::add`; `docs::candidates` skips those same files in an
  automatic search (it keeps only `mode == "search"`), so nothing else
  numbered them either. The model was marked a liar for citing a document it
  really had been handed, and the warning that should mean "check this
  yourself" fired on the honest case - the **common** case, since a short
  document is exactly the one a person sends whole.

  The fix. `ProjectFileText` carries the object id, so a file in the prompt
  can be a source at all. The files section is rendered like the passages,
  `[n] name` then the text, and repeats the citing rule, because a chat with
  files and no passages never saw that rule before. The numbers are assigned
  **after** the passages', which works because of an ordering that was already
  there: passages are laid out first and keep a prefix of their numbers when
  the weakest are cut, so a file can never take a number a passage had. A file
  goes in whole or not at all, so `files_kept` is all or none, and a file that
  did not fit takes no number - a number the model never saw is one it could
  cite without being given it.

  Proved twice. A unit test fails with the right message when the number is
  taken out of the rendering, checked by taking it out. And the run that found
  it was done again, same documents, same question, the same file in whole-file
  mode: 2 marks, 2 sources, no warning chip, and clicking `[2]` shows the whole
  file in the proof panel under its name, with no page, because a whole file
  has no one page to point at.

  What it costs: the whole file's text is saved in `messages.sources` for every
  answer that cites it. Bounded by what fits the prompt, and not measured as a
  problem; worth watching if a chat cites a long file many times.
- T9.22 **Nothing checks an answer's `[n]`, or the words in front of it,
  outside the chip that draws them.** Found 2026-12-20 while building T7.4;
  scoped the same day after reading UpaSārathi
  (`github.com/HimanshuMohanty-Git24/upasarathi`, MIT), which does this in
  code and has a recorded run of it catching a model inventing a verse.
  `core/docs.rs` says in two places that "the app checks each [n] the model
  wrote against it", and no Rust does.
  The only check is `CitationChip`, which marks an unknown number `n?` as it
  renders.
  That serves the reader and nothing else: saving as Word keeps the invented
  number, the run is still recorded as done, and no count exists to measure a
  model by.
  Worse, **the number is all that is checked**.
  The model can write "the coupling bolts are tightened to 95 Nm [3]" where
  passage 3 says 85 Nm, and the chip stays green.
  For a maintenance manual that is a wrong torque figure wearing a source
  number, which is what makes it look checked.

  **The whole of it, and no more:**
  - A new `core/cite.rs` holding one pure function,
    `check(answer, &[Hit]) -> Report`. No I/O, no model call, no new crate.
  - It finds every `[n]` and reports the ones no passage carries. This is what
    `CitationChip` already does, moved to where the loop and the save path can
    both reach it.
  - It finds every span in quotation marks, and looks for it in the passage
    that sentence cites: slide a window along the span, count how many windows
    occur in the passage, and call it found at half or better. This is
    UpaSārathi's `locate()`, rewritten in Rust. It is a string match, not a
    model.
  - **Quoted spans only.** Their corpus is Sanskrit, where quoting is exact.
    Ours is any PDF, and our users paraphrase. Check every sentence and it
    cries wolf until somebody turns it off.
  - One integer column, `runs.unfound_sources`, on a table that already
    exists. The run view from T5.1 already draws a line for each run and can
    carry it.

  **What it must not become:**
  - No new screen, no new panel, no new settings switch.
  - No new table, and no column on `messages`.
  - No model call, and so no repair pass yet. A repair pass is a second call
    on every failing answer, and the Phase 0 gate measured that family at 0.67
    against a 0.67 baseline. Build the check, see how often it fires, then
    decide.
  - It reports; it does not refuse. The answer is still shown.
  - No judge and no three-way benchmark. That grades models, which
    `scripts/gate/` already does for this project.

  Size if it is done right: one Rust file of about 80 lines with its tests,
  one migration line, one line in `RunDetails.tsx`. **done 2026-12-22**. `core/cite.rs` checks each source number and each quotation, and the answer says how many could not be found.
- T9.25 **The app cannot say "your documents do not cover this".** Noticed
  2026-12-20 beside T9.22. Renumbered from T9.24 the same day: two different
  items had been given that number.
  `retrieve` filters at `MIN_SCORE` 0.35, lets a keyword match through as an
  escape hatch, and then hands over whatever survives.
  Nothing says "the search found nothing close", so a few weak passages reach
  the prompt and the model dutifully cites them.
  UpaSārathi makes this a first-class state, `INSUFFICIENT_EVIDENCE`, and
  refuses on it.
  Ours need not refuse. It needs to tell the model plainly, in the passage
  block it already writes, that nothing matched, so "I cannot find this in
  your documents" becomes the obvious thing to say.
  Kept apart from T9.22 on purpose: that one is a check after the answer, this
  is one line of prompt before it. **done 2026-12-22**. When nothing matches, the passage block says so in plain words.
- T9.23 **A screenshot of this app over CDP can be a frozen frame.** Found
  2026-12-20, the hard way: a light-mode check "passed" on a picture of the
  dark app. `Page.captureScreenshot` on WebView2 returns the last frame the
  compositor drew whenever the window is not being presented, which it is not
  while another app is in front. Proved by painting the body red and getting a
  byte-identical PNG. `fromSurface: false` does not help, and
  `Page.startScreencast` yields no frames at all. What works: set
  `Emulation.setDeviceMetricsOverride`, then capture with
  `captureBeyondViewport: true`, which goes through a fresh raster.
  `scripts/e2e` takes no screenshots, so nothing in the repository is wrong
  today, but the next person to add one will walk into this. **Any
  visual claim in this plan made from a screenshot before this date should be
  treated as unproven until it is looked at again.**
- T9.21 **An editing run cannot see uncommitted work, and applying its diff
  onto a dirty file is untested.** Found 2026-12-20 by the Phase 5 done-when
  check. The scratch copy is `git worktree add --detach HEAD`, so it holds the
  project as last committed: a file the person has edited but not committed is
  stale in the copy, and a file they have just created is not in it at all.
  The run is now told this in plain words at the start, with the file names, so
  it stops hunting - but it still cannot act on those files. Approving a diff
  built against HEAD onto a working tree that has its own changes to the same
  lines should fail at `git apply` rather than clobber anything, because git
  checks context lines, but **that has not been tested**. Basing the copy on
  `git stash create` instead would include uncommitted tracked changes and
  still miss untracked files. This is a design decision, not an oversight, and
  it should be decided rather than guessed. **done 2026-12-22**. Decision: the scratch copy starts from the files as they are now, with uncommitted and new files in it, and the diff is made against that. Tested in Rust, also for a project in a subfolder of a repository, where files were skipped before.
- T9.20 **The task list has no way to add a task by hand.** The person can tick
  one off, reword it and take it out, but a new one has to be asked for in the
  chat. Small, and worth doing when the list is used in anger. **done 2026-12-22**. "Add a plan step" in the chat menu, and "Add a step" on the list. In the first version the message box took the cursor back, so the step was sent to the model; the app test caught it, and it is fixed.
- T9.11 The build warns that the identifier `com.anukri.app` ends in `.app`, which clashes with app bundles on macOS. **not done, on purpose for now.** Changing it moves every user's data folder again (the rename just moved it to `com.anukri.app`). It only matters if a macOS build is ever made; decide then.
- T9.12 The e2e scripts only found the dev app (`localhost:1420`). **fixed 2026-12-17**: they now find the dev app or the installed one (`tauri.localhost`) and take addresses from the page.
- T9.13 The Save menu under an answer opened downward onto the chat box, which floats over the bottom of the chat, so its PDF row sat under the box's text. **fixed 2026-12-18**: it opens upward, and flips down by itself when there is no room above. Found by the export test's position check.
- T9.26 **Opening an artifact pushed half the app off screen, with no way
  back.** Found by the user 2026-12-21. **fixed 2026-12-21.** Reproduced in
  the app: in a 1707px window the chat page grew to 2790px, chat and
  artifact 1395px each, and the right half was cut off by `overflow-hidden`.
  Cause: the column that holds every page in `AppShell.tsx` had no
  `min-w-0`, and a flex item is never narrower than its content by default.
  The artifact's code had a line about 2200px long, so the whole app took
  that width. With `min-w-0` the page is 1458px, 729px each, and closing the
  artifact gives the chat its width back. The same fault would hit any page
  with one long unbroken line. Second fault, found while checking: the code
  view used `ScrollArea`, which scrolls only up and down, so the end of a
  long line could never be seen. It is a plain scrolling box now, with both
  scrollbars. **Not changed:** the artifact panel still has the old look (a
  strip inside the page, not a sheet beside it like the proof panel). That
  belongs to T7.10, which redesigns long pieces as their own documents.
  **Update 2026-12-21:** T7.10 replaced the artifact panel with the draft panel, a sheet beside the chat.
- T9.27 **The model saw its own changes only on the next run.** Found by the T7.10 test 2026-12-21. **fixed 2026-12-21.**
  The system prompt was built once, before the first step of a run, and reused on every step.
  So after `edit_draft`, the next step still showed the old text, and the model made the same edit again: the draft got the new step twice.
  The task list had the same fault, though its comment said it was read fresh on every step.
  The prompt now keeps its parts, and before every step after the first, the task list and the drafts are read again and put back in their places (`Assembled::system_with`).
  Test: `the_task_list_and_the_drafts_are_read_again_each_step`. Checked with the real model: one request, one new version.
- T9.28 **Saving an answer that is all HTML code as Word gives a Word file full of code.** Found 2026-12-21 while doing T7.8. Such a piece is now usually a code draft, saved as its own file, so this matters less. **done 2026-12-22**. An answer that is only code gets one button, for example "Save as .js". Seen in the app; the Save window itself was not clicked.
- T9.29 **The Save button under an older answer shows only when the pointer is over that answer.** Found 2026-12-21 while doing T7.8. The latest answer has the header button and Ctrl S. **done 2026-12-22**. The buttons are always shown.

#### Found by the UX pass, 2026-12-22

The full critique is in `docs/design/2026-12-22-ux-critique.md`.

- T9.30 **Stop did nothing while the model wrote a draft.** **fixed 2026-12-22.** Reproduced: the run went on for about 50 seconds after the click. The flag was read only between chunks, and Ollama sends none while it writes a tool call. The wait itself now watches the flag (`or_cancelled` in `core/run.rs`). Checked in the app: stopped in 0.5 s.
- T9.31 **`npm test` could not start on Windows.** **fixed 2026-12-22.** Node puts a Unix script called `npm` beside `npm.cmd`, and the lookup took the script. On Windows a bare name now counts only when it has a runnable extension. Checked in the app with a real `npm test`.
- T9.32 **Enter in Search did nothing when the first result was a chat.** **fixed 2026-12-22.** The highlight stayed on a row that was no longer listed. Checked in the app with three searches.
- T9.33 **Empty checkboxes in a draft were solid black squares in dark mode, with a bullet beside them.** **fixed 2026-12-22**, seen in the app.
- T9.34 **At the smallest window with a draft open, Send was off screen.** **fixed 2026-12-22.** The room meter gives way first. Seen in the app at 900 x 600.
- T9.35 **Wrong words.** **fixed 2026-12-22.** The folder text said "never changed", though an approved edit changes it. The delete text named a "Recent" list that does not exist. Three tools showed code names in the menu.
- T9.36 **File tools are off, hidden, and forgotten at restart; the project page's menu says to link a folder that is linked.** **done 2026-12-22**. Reading the project files is on by default in a project with a folder. One choice in the message box, "Read only" or "Can edit", is saved with the chat (`sessions.tools`, migration 018). Web search is its own switch. Checked in the app, also after a reload.
- T9.37 **Half-written messages and memory notes are lost when you change page.** **done 2026-12-22**. Each chat keeps its unsent text and files. Memory notes, instructions and drafts save by themselves and say so. Checked in the app.
- T9.38 **Start cards send at once, before a file or notes can be added.** **done 2026-12-22**. A card fills the box and waits. Checked in the app.
- T9.39 **The proof panel does not scroll to or mark the proving sentence.** **done 2026-12-22**. The panel scrolls to the closest sentence and marks it, and says that it is the closest match (`proof.ts`, with a check). Checked in the app in light and dark.
- T9.40 **Four places set how the model behaves.** **done 2026-12-22**. A project has one Instructions field, in its Settings tab. The memory note `persona` is retired: the model cannot write it, and it is still sent and shown only while it has text.
- T9.41 **The run view shows raw tool names and JSON, and "Done" beside "Working. Step 0 of 32".** The change review is an uncolored git diff, and applying it gives no message. **done 2026-12-22**. Steps and tools have plain words, the wait shows what happens and for how long, the diff has colors, and applying says so and shows the check results. Checked in the app.
- T9.42 **The graph opens too small to read.** **done 2026-12-22**. The graph fits its box, and Arrange spreads it so that names do not cover each other. Checked in the app.
- T9.43 **Page columns do not line up.** **done 2026-12-22**. Checked in the app.
- T9.44 **The model name shows twice, and "Save as Word" is the loudest button on every chat.** **done 2026-12-22**. The model is named only in the box, and Save is an outline button.
- T9.45 **Chat names are cut in the middle of a word.** **done 2026-12-22**. Cause: naming used a helper model that was not installed. It now falls back to a model that is there, and the first name ends at a whole word. Checked in the app.
- T9.46 **Settings shows a 256K context for a model that runs at 32K.** **done 2026-12-22**. It says "32K of 256K".
- T9.47 **A dead model server gives a raw error with no next step.** **done 2026-12-22**. The box and the answer say that Ollama cannot be reached, with "Ask again" and "Change the address". Checked in the app.
- T9.48 **Ctrl N does not put the cursor in the message box.** **done 2026-12-22**. Checked in the app.

#### Found while fixing the list above, 2026-12-22

- T9.49 **Editing the first question of a chat added it as a new question at the end, and an edited question lost its files.** **fixed 2026-12-22.** Reproduced in the app. Both wordings are now versions of one question, and the files stay. One function builds the thread (`src/utils/thread.ts`, with a check).
- T9.50 **Earlier versions of an edited question could not be reached.** **fixed 2026-12-22**: "1 / 2" under the question. Checked in the app.
- T9.51 **"Answer again" forgot the files of the question.** **fixed 2026-12-22.** Checked in the app.
- T9.52 **While an answer was written, tool results showed without a name.** **fixed 2026-12-22.** Seen in the app.
- T9.53 **The first message of a new project chat could vanish from the page.** **fixed 2026-12-22.** Checked in the app.
- T9.54 **The default model and the default persona were not used, and the memory switch did nothing.** **fixed 2026-12-22.** The default model was checked in the app after a reload; the other two only in code.
- T9.55 **The embedding model took 4.6 GB of graphics memory.** **fixed 2026-12-22**: 1.2 GB, with a window of 4096 tokens.
- T9.56 **Summaries of other chats delayed every question in a project.** **fixed 2026-12-22**: they are made after the answer.
- T9.57 **A chat from this minute said "less than amin ago".** **fixed 2026-12-22.**
- T9.58 **`get_run` failed for every run.** **fixed 2026-12-23**: it read two columns fewer than the row has.
- T9.59 **Search found titles only.** **fixed 2026-12-23**: a word inside a chat finds the chat.
- T9.60 **Ideas lay on top of each other in the graph, and lines made loops.** **fixed 2026-12-23.**
- T9.61 **A fork lost the answer when the model had used a tool.** **fixed 2026-12-23**: it copied up to the call to the tool, and not to the end of the answer. Reproduced and checked in the app.
- T9.62 **"Remember this" pressed again saved a copy of the start of the answer.** **fixed 2026-12-23**: it says "Already noted".
- T9.63 **A new name or a pin moved an old chat to "Today".** **fixed 2026-12-23.**
- T9.64 **"Show what changed" pushed the top of the draft panel out of view.** **fixed 2026-12-23**: hidden words for screen readers stood outside the box that scrolls. Reproduced and checked in the app.
- T9.65 **The Drafts page was wider than a small window.** **fixed 2026-12-23.** Checked at 900 by 650.
- T9.66 **A source mark that points to an earlier answer is dead.** **fixed 2026-12-23.** Each answer started its numbers at 1 again, and kept only its own passages. Numbers now go on through a chat, and an answer keeps the earlier passages that it names. Checked with the real model. Answers saved before the fix keep their dead marks.
- T9.67 **"Use the web" in the plus menu was not in line with the other rows.** **fixed 2026-12-23.** The place for the check mark was on the left. It is now at the right end, in every menu with a check mark.
- T9.68 **Long names in the side bar were cut off early with "...".** **fixed 2026-12-23**, asked by the user. A name now uses the whole row and fades out at the end, and only when it is too long (`fade-end` in `index.css`). It makes room for the three dots only while the row is in use. The dots of a workspace no longer show while the pointer is on a chat inside it.
- T9.69 **Enter in the first moment after a new chat opens sends nothing.** **fixed 2026-12-23.** The box could not send until the list of models was there. Enter now waits, says so, and the message goes by itself. The same holds while a file is still being read.
- T9.70 **Source marks for a short attached file led nowhere.** found and **fixed 2026-12-23.** A short file goes to the model whole, but had no source number, so the model made numbers up. It now has one number, like a workspace file (T9.24), and the panel marks the sentence. Answers saved before the fix keep their dead marks.
- T9.71 **Two chats that answered at the same time mixed their text on screen.** found and **fixed 2026-12-23.** All chats shared one place for the running text. Each run now keeps its own. The saved answers were always right.
- T9.72 The two pictures in the README show the old logo and the old look of the app. **done 2026-12-23.** A new pair with the test manuals, and one picture of the first start.
- T9.73 With a source open beside a chat, a workspace name with a space broke into two lines. **done 2026-12-23.**
- T9.74 The model that reads scanned pages (`glm-ocr`) stood in the list of chat models. **done 2026-12-23.**
- T9.75 Try `qwen3.5:9b` and `qwen3.5:4b` with the document questions of the gate, because the first start offers them on smaller cards. **open, found 2026-12-23.** It needs a download of 6.6 and 3.3 GB.
- T9.76 Deleting a chat left its attached files in the `objects` folder. **fixed 2026-12-23.** The files go with the chat now, but only when no fork, workspace or document still uses them.
- T9.77 Files that chats deleted before T9.76 left behind are still in the `objects` folder. **open, found 2026-12-23.** They need the person's yes, because a deleted file does not come back.
- T9.78 Compare models that read scanned pages: `glm-ocr`, PaddleOCR-VL, DeepSeek-OCR-2, and Tesseract, on the same real pages, some with handwriting. **open.** From an exploration of 2026-12-19. Measure the wrong words, the seconds for a page, and the memory.
- T9.79 One interface for model servers, in Rust, with two kinds: Ollama, and any server that speaks the OpenAI format (llama.cpp, LM Studio). **open.** From the same exploration. After T9.75, because it only pays off when the small models are good enough.
  Dropped from it: Unlimited-SVG. It turns a picture into lines, and does not draw from words.

**Tried in the real app on 2026-12-23, after they stood as "not tested" for some days.** All of them work: attach a file with the Windows file picker, save to Word and to PDF with the Windows save window, a default persona in a new chat, the notes switch off and on, a YouTube video without captions (the answer says that it read only the description), and the last Delete button for chats and for a workspace.


### Dropped on purpose
- Multi-vendor adapters for Claude Code, Codex, and ACP. dropped. No longer the product.
- Quota-aware router and quota sensors. dropped. One local arm, free tokens.
- Cross-vendor leaderboard, posteriors, and priors. dropped.
- Duels across vendors. dropped. May return later as one model against two prompts.

## 10. Risks

| Risk | Mitigation |
|---|---|
| The model is too weak and no harness saves it | Phase 0 measures this first, and the result is reported either way |
| The real context window is far smaller than hoped | Phase 0 measures it; the assembler is built around a budget, not around a fixed number |
| Both models do not stay resident under load | Verified they fit by weight, 21.7 GB of 24 GB; measure again with KV cache during Phase 0 |
| Scope creep rebuilds all five old half-features | Section 8 is the contract; the pipeline editor is hidden in Phase 1 |
| Rust is slower to write than TypeScript for this | Accepted. One process and one language beats a second runtime to install and supervise |
| A long run blocks the UI | Phase 1 makes commands async and moves the loop off the main thread |
| The Kind B index rots into duplicates | Dedupe on write, T5.4 |

## 11. What is taken from the 2026-08-21 draft

The draft answered a different question.
It built a cockpit that drives other vendors' agents and scores them.
This plan builds the agent itself.
So the draft is a parts bin, not a foundation.

Taken:

1. The `RunEvent` type at draft line 96. One page of types, reused for `core/events.rs`.
2. The permission policy at draft line 109. The safe, ask, and auto split, and the command allow-list.
3. Three verified facts: no Windows Sandbox on Windows 11 Home so worktrees are the isolation; LLM verifiers rubber-stamped 49 percent of grader-failing work; chains pay off when a cheap executor is paired with a test verifier.
4. The bug list in `docs/research/verdant-audit.md`.

Dropped: adapters, the router, posteriors, duels, quota sensors, the leaderboard, the priors file, and the TypeScript daemon.

One finding in the draft argues for this plan rather than against it.
Draft line 16 says the routing arm must be the harness, model, config, and workflow together, not the model, because the same model swings more than 20 points across harnesses.
That is the evidence that harness quality dominates model quality.

## 12. Testing

Stdlib only. No new frameworks.

- Rust: `cargo test`. One test per non-trivial module, and it must fail if that module's logic breaks.
- Required by Phase 1: step cap, cancel path, event ordering, `fork_session` column coverage.
- Required by Phase 2: priority and cap selection, token calibration maths.
- Required by Phase 3: permission allow-list decisions, each checker, worktree create and discard.
- End to end: Playwright is already in `devDependencies`. One run per task type, driven over WebView2 CDP.
- Add a lint step. There is none today.

## 13. Blocked on you

- ~~Web search~~: **decided 2026-12-18: keep DuckDuckGo.** A burst of searches can still be blocked for a few minutes; the app says so plainly (T9.8). A search service (SearXNG, or a paid API) stays possible later.
- Which three tasks to use for the Phase 0 gate. Pick ones you actually care about, not toy tasks.
- The decisions in section 6, if you disagree with any recommendation.
