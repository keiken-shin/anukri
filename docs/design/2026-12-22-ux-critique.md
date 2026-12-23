# UX critique of the running app, 2026-12-22

> Degraded: one reviewer did both the design review and the scan, because no separate reviewers were asked for.

The app was used with real clicks and keys, on a copy of the real data, with `qwen3.8:27b`.
Flows used: search, settings, new project, linked folder, a cited answer, a code fix with approval, a draft, Stop, both themes, the smallest window, and a dead model server.
Every item below has its number in the plan (`docs/specs/2026-11-23-local-harness-restructure.md`).

**Update, 2026-12-22, later:** all the problems named below (T9.36 to T9.48) are fixed.
The plan has the state of each one.
The score and the text below describe the app before the fixes; it was not scored again.
The two questions at the end are still open.

## Score: 22 of 40 (acceptable, large improvements needed)

| # | Heuristic | Score | Main reason |
|---|---|---|---|
| 1 | System status | 2 | A cited answer showed three dots with no words for most of its 25 s. Applying a change says nothing. |
| 2 | Real-world language | 2 | `user_facts`, `task_state`, "Used tools: run_command", raw JSON results. |
| 3 | Control and freedom | 2 | Stop did nothing during a draft (fixed). A draft cannot be edited by hand. |
| 4 | Consistency | 2 | Memories or Memory or Memory index. Content columns do not line up. |
| 5 | Error prevention | 2 | Start cards send too early. Unsaved text is lost with no warning. |
| 6 | Recognition | 3 | Clear sidebar with labels. Tool switches are hidden behind a plus. |
| 7 | Speed for experts | 2 | Ctrl N does not put the cursor in the box. Enter in search was dead (fixed). |
| 8 | Look | 3 | Calm, readable, one accent. Weak use of wide windows. |
| 9 | Error recovery | 2 | A dead server gives a raw network error, with no button to try again or open Settings. |
| 10 | Help | 2 | Good short descriptions, but nothing says that tools are off. |

## Does it feel like its own product?

Partly.
The proof panel, the room meter in pages, and the paper drafts belong only to Anukri.
The start screen, the projects page and the sidebar could belong to any chat app.
The best part of the product, answers with proof, is not shown or explained on the first screen.

The automatic scan found 4 small things: two bouncing-dot animations and two side stripes.
The stripes mark quotes and are fine.

## What works

- The cited answer was correct, and each source opened at the right page.
- The approval step is honest: it shows the exact command or text, and says that nothing has changed yet.
- The room popover explains the model's limit in pages, with exact token counts under it.

## The five largest problems

1. **The tools are the product, and they are hidden and off (T9.36).** Every new chat starts with no file tools. There are ten switches behind a plus. The switches are forgotten when the app restarts. On the project page the menu says "Link a folder" when a folder is already linked. Fix: one choice per chat, "Read only" or "Can edit", with read tools on by default in a project that has a folder.
2. **Typed text is lost (T9.37).** A half-written message or memory note is gone when you open another page. Fix: keep the text per chat, and save memory notes when the field loses focus, as project Instructions do.
3. **The start cards always fail (T9.38).** "Summarize a document I attach" is sent at once, before a file can be attached. Fix: put the text in the box, and open the file picker where a file is needed.
4. **Proof is not pointed at (T9.39).** The panel opens the correct page at its top. The proving sentence was below the fold and not marked. Fix: scroll to the sentence and mark it.
5. **Four places say how the model behaves (T9.40).** Global persona, project persona, project Instructions (in the Files tab), and a memory note called `persona`. Fix: one "Instructions" field per project, in Settings, and one global persona.

## Where each kind of user gets stuck

- **New user:** opens the app on Projects, not on a chat. Presses a start card. Gets "I don't see your notes".
- **Expert:** presses Ctrl N, types, and nothing appears, because the cursor is not in the box.
- **Coder:** asks for a fix, and the model has no file tools. After turning them on, reads a raw git diff with no color.

## Smaller problems

- T9.41 The run view shows raw tool names and JSON, and says "Done" and "Working. Step 0 of 32" together.
- T9.42 The graph opens so small that no label can be read, and part of it is outside the view.
- T9.43 Page columns start at different places: the start screen is left of the chat box, and project tabs use three widths.
- T9.44 The model name is shown twice on every chat. "Save as Word" is the loudest button, also on a chat that is only code.
- T9.45 Chat names are cut at 50 characters, in the middle of a word, and do not improve by themselves in the chats tested.
- T9.46 Settings shows a 256K context for a model that the app runs at 32K.
- T9.47 A dead model server gives a raw error. The model picker first says "Loading".

## Questions to answer

- Should the app open on a chat instead of the projects list?
- Does the Knowledge Graph earn a place in the main menu, or is it a view inside a project?
