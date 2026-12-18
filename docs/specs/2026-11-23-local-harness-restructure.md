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

### Phase 3. Tools, checks, and isolation

Goal: the app can change files and run commands, safely, and prove what it did.

Work:

- Tools: `read_file`, `edit_file`, `run_command`, and keep `web_search`.
- `core/permission.rs` with the safe, ask, and auto policies and the command allow-list.
- A git worktree per run, with approve and discard.
- The three checkers from D4, with retry on failure.
- Fix the path traversal in `read_object_*`.

Done when: a run edits a file in a worktree, runs the tests, fails a check, retries, passes, and you approve the diff.

### Phase 4. The code map

Goal: a big repository fits in a small prompt.

Work:

- `core/map.rs` with tree-sitter for Rust and TypeScript.
- Symbols, definitions, references, and imports, built deterministically and cached.
- Register the map as a context source, so the assembler can query it.
- Re-point the graph page at the map.

Done when: a question about this repository is answered using the map, with no full file in the prompt, and the graph page draws the map.

### Phase 5. Surfaces

Goal: the three faces, on the same core.

Work:

- A run view: the event stream, the diff, the check results, and inline permission prompts.
- A task list the harness owns, visible and editable.
- Keep the canvas as it is.
- Point the graph page at two indexes: the code map, and the memory index.
- Role split: `qwen3.8:27b` works, `ornith:9b` summarises, extracts, titles, critiques, and dedupes.

Done when: all three task types from Phase 0 run from the GUI, start to finish.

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
- T0.7 Replace the two saturated gate tasks before any future gate run. **deferred.** Not needed to proceed, only to measure again later. Three candidates proposed 2026-12-17, all about documents, each with a mechanical check, **waiting on your pick**: (1) a value that a later document revision changed, asked with both revisions loaded; pass means the newer value and its file and page. (2) A question the documents do not answer; pass means it says so and gives no number. (3) "Put the open findings from these three reports in a Word file with a table"; pass means one row per finding, each with its source.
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
- T1.13 Add a linter. **deferred, not done.** The repo has none. TypeScript's unused-code checks report 70 findings, nearly all pre-existing in files this phase did not touch, so this is its own task. Dead code inside the touched files was removed.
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
- T2.15 Re-budget tool results added during a run. **deferred.** Each tool output is already capped at about 7500 tokens.
- T2.16 Chats inside a project do not see the global blocks. **decided 2026-12-10:** `user_facts` is global everywhere. Moved to R1.6.
- T2.17 The old `memories` list never reaches a prompt. **decided 2026-12-10:** move its rows into `user_facts` and remove the list. This machine has 0 rows. Moved to R1.8.
- T2.18 Image attachments are not counted in the budget. **deferred.** Calibration already ignores the samples they distort.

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
- R1.13 Video files. **deferred, not Monday.** Needs frames plus speech-to-text, and Ollama has no speech model.
- R1.14 YouTube links. **deferred, not Monday.** Needs the internet, which conflicts with R1.9; needs your decision on whether that is allowed.
- R1.15 Scanned PDFs, through `glm-ocr`. **deferred, not Monday.** Needs PDF pages rendered to images first.
- R1.16 Installer code signing. **deferred.** Without it Windows SmartScreen warns on install; your IT may need to allow it.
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
- R1.26 Open the source file at the cited page from a source chip, and mark the cited sentence. **deferred, not Monday.**
  Needs a per-file opener permission and a way to pick the sentence; the passage text is enough to check a claim.
- R1.27 The search placed a strong passage that got in on leftover room after weaker ones from other files, so a short prompt would cut it first (found while testing R1.25: the relief-valve page came 8th of 8). **fixed 2026-12-10**: passages are ordered by score after the per-file cap; it now comes 5th. Rust test proven to fail without the fix.
- R1.28 The answer view called a React hook after an early return, which can crash the chat when a message group goes from empty to filled (older than R1, seen in passing). **fixed 2026-12-10**, type checked and seen in the app.
- R1.22 Very long questions: only the first 2,000 characters of the user's message are used as the search query. **known limit, accepted.**
- R1.29 The first question after the app starts can go out with no document passages and no document tools, and the model then says it cannot see the documents. Seen once on 2026-12-10, on a fresh start with a project's linked folder: the same question a minute later had the passages. Most likely the embedding model was still loading in Ollama and the failed search was dropped silently. **fixed 2026-12-17, cause still not reproduced.** Tried on this PC: a cold embedding model loads in about 2 seconds and the search works, so the failure needs Ollama still starting or busy. Now a failed search is tried twice more (after 2 and 4 seconds). If it still fails, the model is told in its prompt that the documents could not be searched this time and that it must say so, not claim it cannot see them; the context report shows the reason as before. When there are no passages because new files are still being read, the model is told that instead. Evidence: a Rust test checks the note reaches the prompt; in the app, files marked "reading" still had their old passages, so a re-read never hides a file, only a brand-new one waits. The failure path itself has not been seen in the app.

### Phase 3
- T3.1 `read_file`, `edit_file`, `run_command` tools. planned.
- T3.2 `core/permission.rs` and the allow-list. planned.
- T3.3 Worktree per run, approve and discard. planned.
- T3.4 Schema checker. planned.
- T3.5 Diff-applies checker. planned.
- T3.6 Tests and typecheck checker with detection. planned.
- T3.7 Retry on failed check. planned.
- T3.8 Fix `read_object_*` path traversal. planned.

### Phase 4
- T4.1 tree-sitter for Rust and TypeScript. planned.
- T4.2 Symbol map build and cache. planned.
- T4.3 Register the map as a context source. planned.
- T4.4 Re-point the graph page at the map. planned.

### Phase 5
- T5.1 Run view. planned.
- T5.2 Harness task list. planned.
- T5.3 Memory index view on the graph page. planned.
- T5.4 Kind B dedupe on write. planned.
- T5.5 Two-model role split. planned.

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
- T6.13 Replace five Rust crates that `cargo audit` marks unmaintained (warnings, not vulnerabilities). **partly done 2026-12-17.** `chrono` is gone from the app: its only use was the current time as text, now a small standard-library helper that writes the same format, with tests against known dates. `cargo audit` still lists it, because the lock file keeps it as an unused option of `serde_with` (through Tauri); it is not built. **Still open, waiting on other projects:** `ttf-parser` (through `pdf-extract` and `lopdf`, already the newest versions) and `zbus_names`, `zvariant`, `zvariant_derive` (Tauri's Linux code).
- T6.14 Remove the Sessions and Models pages. **done 2026-12-16**: Recent in the sidebar lists only chats outside projects, grouped by date, and Search covers the rest. Installed models, the default model and the Ollama address are in Settings, Models.
- T6.15 Context window as a slider with fixed stops (4K to 256K) instead of a number field. **done 2026-12-16.**
- T6.16 Persona pictures: 16 abstract pictures made with the local ComfyUI, one picked at random for each new persona (migration 014), changeable in the persona editor. **done 2026-12-16.**
- T6.17 Session previews held the model's `<think>` text. **done 2026-12-16**: the preview now stores the answer only, and Search hides old previews that are only reasoning.

### Carried bugs, not yet scheduled
- T9.1 Tools toggled before the first message are ignored. **fixed 2026-12-17.** Cause: a chat box with no chat yet keeps its switches under an empty id, and the first message creates the chat under a new id, so the switches were looked up under the wrong key. They now move to the new chat when it is created. Checked in the app: Web search switched on in a new chat, and the model searched on the first message.
- T9.2 Regenerate after a tool call does nothing. **fixed 2026-12-17.** Reproduced in the app: after a tool call the answer's parent is the tool result, and "Answer again" only looked one step up for the question, so it stopped silently. It now walks up to the question. Checked: a second answer appeared ("2 / 2"), and it called the tool again.
- T9.3 File "Summarize" fails on a provider id mismatch. **fixed in Phase 2, checked in the app 2026-12-17**: a correct summary appeared under the file. One more fix on the way: it fell back to `localhost` for the Ollama address, where the chat uses the provider's address, so on a team setup with a separate GPU server it would miss; it now uses the same address as the chat.
- T9.4 Ordered list numbering and font ligatures render wrong. deferred.
- T9.5 Pipelines page double sidebar. deferred, the page is being hidden.
- T9.6 Clean the stale 7.5 GB `src-tauri/target`. **done 2026-12-17**: it had grown to 22.3 GB in the main checkout; `cargo clean` removed it. It is only a build cache and the next build makes it again.
- T9.7 The chat header leaves a wide gap between the chat title and the model name, because the hidden rename and delete buttons still take up space. **done 2026-12-16** with T6.11: the header is now a breadcrumb with a menu for rename and delete, and the model sits right after the title. Seen in the light and dark screenshots.

- T9.8 Web search returned "no results" again and again. **fixed 2026-12-17.** Reproduced: after three quick searches DuckDuckGo answers with status 202 and a bot check page, which the tool read as an empty result, so the model kept searching and kept the block on. Now the block is reported plainly, and no search is sent for 5 minutes. Checked in the app: one search, then a clear "unavailable for about 5 minutes" answer. The app does not try to get past the bot check. A dependable search needs a search service; see section 13.
- T9.9 A long linked-folder path was cut with no "..." (the title is a flex box, where an ellipsis never shows). **fixed 2026-12-17**, seen in the app.
- T9.10 The Projects page still said "sessions" after Sessions were removed. **fixed 2026-12-17**: "chats".
- T9.11 The build warns that the identifier `com.anukri.app` ends in `.app`, which clashes with app bundles on macOS. **not done, on purpose for now.** Changing it moves every user's data folder again (the rename just moved it to `com.anukri.app`). It only matters if a macOS build is ever made; decide then.
- T9.12 The e2e scripts only found the dev app (`localhost:1420`). **fixed 2026-12-17**: they now find the dev app or the installed one (`tauri.localhost`) and take addresses from the page.
- T9.13 The Save menu under an answer opened downward onto the chat box, which floats over the bottom of the chat, so its PDF row sat under the box's text. **fixed 2026-12-18**: it opens upward, and flips down by itself when there is no room above. Found by the export test's position check.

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
