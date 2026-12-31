# Plan

What is still open, what we left out on purpose, and what happened up to the first public release.
Version 0.2.0 is out since 2026-12-31.
This is the tracker: every open task is here, with its state.
A finished task leaves this page.

Task numbers such as `T9.22` or `R1.13` also stand in code comments and commit messages.
The old plan holds the full story of each one:

```bash
git log --oneline -- docs/specs   # find the last commit that had it
git show <commit>:docs/specs/2026-11-23-local-harness-restructure.md
```

## The first public version, 0.2.0

**Released 2026-12-31** from `2a62018`: [the release](https://github.com/keiken-shin/anukri/releases/tag/v0.2.0).

**The versions until then** (decided 2026-12-25)

1. **0.1.8** is the first test version with updates inside the app. Built 2026-12-25 from `a3b5f9c`, and once more 2026-12-26 from `0ef4334` with the new logo (T10.43, T10.44) and the voice fix (T10.42), because nobody else had it yet. The new one is checked from the unpacked installer: the first start, one chat, the version page, the icons and both installer pictures. The draft on GitHub is still the first build.
2. What the tests find is collected on `main`. A small mend does not get a version of its own.
3. **0.1.9** is the last test. It is built once, when it holds everything that 0.2.0 will hold. Built 2026-12-31 from `0053bd5`. Tried from the unpacked installer: the first start, chats from the older version, a source of a deleted file, and the tests for long work, tabs and right-click. The installer of 0.2.0 that GitHub made passed the same tests, and its signature is right.
4. **0.2.0** is the same as 0.1.9, with only the number changed. If 0.1.9 shows a real fault, it is mended and 0.1.9 is tested again before that.

**Make the house ready**

| Task | State |
|---|---|
| T10.1 Bring all finished work together on `main`, and push it. The license reaches GitHub with it | done 2026-12-25 |
| T10.2 GitHub runs the tests for each change (`.github/workflows/test.yml`) | done 2026-12-25: the first run passed, in 7 minutes |
| T10.3 Rules for `main`: changes come as pull requests, and the tests must pass | done 2026-12-25. The maintainer can still pass them in an emergency |
| T10.4 Test gaps found on 2026-12-25, and `scripts/e2e` without a fixed folder | done 2026-12-25. The six scripts follow the app of today, and take any model |
| T10.4b Break the whole core on purpose once with `cargo-mutants`, and close what it finds | open |
| T10.5 `CONTRIBUTING.md`, T10.6 `TESTCASES.md`, T10.7 `USAGE.md`, T10.11 forms for issues and pull requests | done 2026-12-25 |
| T10.8 `CHANGELOG.md`, made by git-cliff from the commits | done 2026-12-25: `scripts/version.mjs` makes it with each new number |
| T10.9 `CODE_OF_CONDUCT.md` | written, with support@anukri.com |
| T10.10 `SECURITY.md`, and private reports turned on in GitHub | done 2026-12-25 |
| T10.27 One milestone for the next version, all other tasks loose. Then the open tasks move from this page to GitHub issues | the milestone 0.2.0 is there; moving the open tasks is open |

**Easy setup, for people who are not technical**

| Task | State |
|---|---|
| T10.28 Trial: a small llama.cpp build (Vulkan, 31 MB) with the offered models | done 2026-12-25, it passed ([measured](model-tests.md#the-small-engine)). So Anukri will bring this engine itself |
| T10.29 One button in the first start gets the program and the models | built 2026-12-25, and tried in the real app with the real download of the small model (4.1 GB). The medium and the large one passed too |
| T10.30 Anukri starts its engine with itself, stops it and removes it | built 2026-12-25. Getting a newer engine comes with the first new version of it: each version has a folder of its own already |
| T10.31 The model fits the computer: the graphics card, the normal memory and the free disk space count, the person can pick another one, and slow is said before the download. Without a strong card, both ways are measured and the faster one stays | built 2026-12-25; tried on an RTX 5090, and on the same computer without it. Open: an AMD card, and a real office laptop |
| T10.37 Remove one model of our engine, and not all of them. Now it is the engine with everything or nothing | open, for later |
| T10.36 Two people at home who are not technical set up Anukri alone, while somebody only watches and writes down where they stop | open, the button is there |

**The release**

| Task | State |
|---|---|
| T9.94 Build the public installer in a neutral folder. A C library writes the folder of the person who builds into the program, 14 times, and Rust's `--remap-path-prefix` does not reach it. GitHub's computers are such a folder | done 2026-12-25: the practice run on GitHub made one, and the folder of the maintainer is not in it |
| T10.13 One button makes a release: installer, checksum and changes, as a draft that the maintainer publishes ([how](releasing.md)). The Website job puts the newest release on the download button | written 2026-12-25, and each step was run here in a fresh copy with a throwaway key. The practice run on GitHub worked too, in 17 minutes. The first real one made 0.2.0 on 2026-12-31. Open: the Website job after it |
| T10.40 The Rust libraries come from crates.io, and no longer from a copy server (`rsproxy.cn`) | done 2026-12-25 |
| T10.14 Trademark check for the name and the logo. First search done 2026-12-23. The name was searched in the Indian register on 2026-12-25, in classes 9 and 42, by letters and by sound: no equal name | the name is good enough for 0.2.0; the cat in the Indian register, and a lawyer's opinion, are open |
| T10.15 Three people ran 0.1.6 on Windows 11, with cards such as an RTX 3070 and an RTX 4070 | done 2026-12-25; which models they used is open |
| T10.16 The README and the guide say how to get the installer, what the warning of Windows means, which model you get, and how updates work | written 2026-12-25. The line "comes soon" is out of `README.md` since 2026-12-31, with new pictures. Open: add what the home test shows |
| Get the real voice pack once | done 2026-12-25 from a chat (T10.42). The button on the first start page runs the same code, and was not pressed for the real download |
| Try the app on a computer without an NVIDIA card. Without any graphics card, the smallest model is slow ([measured](model-tests.md)) | open |
| R1.16 Sign the installer. Without it, Windows SmartScreen warns the person. Way: SignPath, free for open source. It wants a project that is released already and known a little, so apply after 0.2.0. It can say no at first. The Microsoft Store is out, decided 2026-12-25: each update waits for days | needed, after 0.2.0 |
| T10.34 Updates from inside the app. It looks once a day on GitHub, with an off switch, shows the new version above Settings, gets the whole installer (13 MB), and starts again with it. A changed file is refused. Never mark a GitHub release as "pre-release": the app reads `releases/latest`, which leaves those out | built 2026-12-25, and tried with two installed copies under another name. Open: one real update, from 0.1.8 to 0.2.0 |
| T10.42 The voice pack needs Microsoft's `vcomp140.dll`, which a clean Windows may not have. Without it no recording and no spoken word was read. Now it comes with the pack, and an older pack gets it too | done 2026-12-25, and in the second build of 0.1.8. The real download (1.3 GB, stopped, closed and gone on), a recording, a video, a source that plays, and the small program without NVIDIA are tried. Open: a clean Windows |
| T10.43 The installer and the uninstaller show our logo, not the picture of the tool that makes them (`npm run logo` draws both pictures) | done 2026-12-26, and in the second build of 0.1.8. The pages are looked at with a dummy that installs nothing. Open: look at them in the home test |
| T10.46 The film has a player of its own (`site/src/film.js`). The time line is the tail of the cat, and you pull the cat to go to another place. The bar has the color of the scene, the four stories have marks, and the mouse is a ball of yarn. The film file now names its colors, so every browser shows the right ones | done and online 2026-12-26. Open: not tested in Safari, Firefox and on a real phone |
| T10.45 The first load of the website on a slow network. The words stood in the corner until the program came. Now the style knows their place, and a ball of yarn draws the cat meanwhile (`#load` in `site/index.html`). Everybody sees the whole drawing once, about 2.5 seconds; a scroll, a click or a key ends it. `node site/check.mjs load` holds the files back and tests it | done and online 2026-12-26. Open: not tested in Safari and Firefox |
| T10.44 The eyes are the logo and the app icon at every size, and the whole cat is the ambassador (decided 2026-12-26). Before, the taskbar and the desktop showed the cat on a scaled screen. The README, the Brand page and the About page say it too | done 2026-12-26, and in the second build of 0.1.8. The website is online with it. Open: look at the taskbar in the home test |
| T10.38 A run that reached its limit of 32 steps ended without an answer. Now the last step is for the answer, without tools | done 2026-12-25 |
| T10.39 Anukri opens on the start page with the cat, and not on Workspaces, which is empty for a new person | done 2026-12-25 |
| T10.35 An own web address: `anukri.com`, with the mail address support@anukri.com | done 2026-12-25: the website is at https://anukri.com, with https, and the old address leads there |

**Show it, and let it grow**

| Task | State |
|---|---|
| T9.99 Put the website and the film online. Both are built (`site/`, `npm run site`). It goes to GitHub Pages at `anukri.com` (T10.17) with `.github/workflows/site.yml`, which the maintainer starts by hand. Online since 2026-12-25 at https://anukri.com. Open: a real phone, and "Get Anukri" goes to GitHub until `site/release.json` names an installer. The pages Contact and "What is up" are there; change "What is up" with each release | online |
| T10.41 Search engines and shared links: a picture for shared links (T10.18, `site/share.mjs`), a real address for each guide topic, a sitemap, and the real address in every page | done and online 2026-12-25. Open: tell Google Search Console about the sitemap (the maintainer's account) |
| T10.19 The film on YouTube, and a short cut of it | open |
| T10.20 The words for the launch. T10.21 Share it, one place at a time | open |
| T10.32 See how people respond without counting inside the app: downloads and visits on GitHub, and a visitor counter without cookies on the website | open |
| T10.33 A button "Tell us what you think", which opens a page and sends nothing by itself | open; it can open the Contact page of the website |
| T10.22 Eight to ten small first tasks for helpers. T10.23 GitHub Discussions. T10.24 An answer to each issue within a week | open, after the release |
| T10.25 GitHub Sponsors, for Apple's yearly fee, a Mac and tests on more devices. The maker is named as the maker, not as a sponsor. Words: "I make Anukri in my free time, and I pay for its costs myself. It is free, and it stays free. If you want to help, sponsors pay for a Mac, Apple's yearly fee, and tests on more devices." T10.26 Anukri on a Mac | open, after the release |

**Known limits, and good tasks for helpers**

| Task | State |
|---|---|
| Show the logo to about ten people and ask only "What do you see?" | open |
| Try dictation with real voices, and with a language other than English | open |
| Try `qwen3.5:9b` on a real card with 8 GB. With the search model it needs 7.4 GB, so it is tight | open |
| Try videos other than MP4 | open |
| T9.95 Start on Windows "N" editions, which have no media parts. Since 0.1.1 they are loaded only when they are used. Not tried on a real "N" edition | built, not tried |

## Next

- T9.89 Cloud models, such as OpenAI and Claude, as providers. **open, not decided.**
  They need a key, and they get the questions and the passages from documents. That goes against the promise that everything stays home, so it would be off at first and clearly marked.
  The base is ready for them (`provider/`): OpenAI needs only its address and a key, and Claude needs its own file.
- T9.86 Try Anukri with the real LM Studio, and with vLLM and Jan. **open.**
  llama.cpp is tested for real. LM Studio is tested only with a stand-in that answers as its documents say.
- T9.81 Pictures of notes as a source in a workspace. **open.**
  A photo works in a chat, and a PDF of photos works everywhere. A JPG or PNG cannot be added to a workspace yet.
  A phone photo is large, so it must be made smaller and turned upright first.
- T9.82 Try the app with a real screen reader (Windows Narrator, then NVDA). **open.**
  Every control has a name, a chat says who speaks, and a finished answer is announced. Nobody has listened to it yet.
- T9.83 Slides as drafts. **open, not decided.** Diagrams are done.
  Slides as Markdown, saved as PowerPoint. Versions and edits by hand come with drafts. No free drawing canvas.
- T9.91 A diagram inside a document, as a picture in Word and PDF. **open.**
  In the chat and in a draft it is drawn. A saved document still holds its Mermaid text. A diagram draft can be copied as a picture.
- T9.92 Boxes of a full mind map can touch or cover each other a little. **open.**
  That is Mermaid's own layout. Its tree layout is one more package.
- T9.84 Tools from other programs through MCP. **open, not decided. After the release.**
  Only servers that the person adds, off at first, and each call asks. Every tool costs room in the prompt, so only a few at a time.
- T9.85 A calculator tool, for sums over numbers from documents. **open, not decided.**
- T9.80 A model download can get very slow. **open, seen 2026-12-23.**
  It fell from 6 MB a second to under 1, and was fast again after stop and go on. Anukri could do that by itself.
- T9.77 Delete the files that chats deleted before T9.76 left in the `objects` folder. "Delete" for files in Settings takes them too, with all other files. **open, needs the person's yes.**
- R1.17 Measure several people at once on a team's real server. **open, needs the server.**
  On one 24 GB card, Ollama answered three people one after another: the first words came after 0.9, 5 and 10 seconds.

## Ideas for after 0.2.0

Looked at on 2026-12-28. None of them is decided, except where it says so. The order is a proposal.

- T11.1 Programs of a linked folder ran without a question. **mended 2026-12-28, released in 0.2.0.**
  With "Can edit" on, `cargo test`, `npm run ...` and others started the code of the folder, with all rights of the person. The tests after "Apply to my files" did the same. Now the first one in each chat asks, and the yes is for that chat and that folder only. `git config`, `branch`, `tag` and `worktree` ask each time, and so do git flags that write a file, start a program or read outside the folder.
  `node scripts/e2e/folder-code.mjs` tests it in the real app. Still open: after a yes, the code is not held back by anything (T11.2). And the settings inside a `.git` folder from a stranger can name a program that git itself starts, also when Anukri only makes its copy.
- T11.2 A closed box for programs. **open, not decided.** It is a part of Anukri and not a plugin, because plugins need it.
  First candidate: Microsoft Execution Containers (`mxc-sdk`, a Rust library, MIT). It is a preview, and its pages do not say if Windows Home has it. Try it on Windows 11 Home first. Docker is one more program to install, so it is not for people who are not technical.
- T11.3 Skills: a saved way to do one job, which a person picks or the model gets only when it is needed. **open, not decided.**
  Use the open format `SKILL.md`. Text only at first, no programs in it. Instructions for a workspace, personas and a default persona are there already. Measure if the small models pick the right skill by themselves.
- T11.4 For readers: mark a passage, write a note beside it, and get a short briefing. **open, not decided.** Marks and notes belong in the file panel. The briefing is a skill (T11.3).
- T11.5 The promise about privacy, when cloud models come (T9.89). **open, not decided.**
  Proposal: "You see what leaves, and you decide." Local stays the default, and a workspace can be locked so that it never uses a cloud model. An `https` address with a key can be typed in today, so a cloud server that speaks the OpenAI format may work already. Not tried.
- T11.6 Plugins that bring a program, through MCP (T9.84). **open, not decided.** Needs T11.2 first.
- T11.7 A library of skills and plugins in a repository of its own. **open, not decided.** Skills first. Only what the maker has read gets in, and each entry has a checksum.
- T11.8 Measure lengths in a photo. **open, not decided.** Good as the first plugin.
  One photo has no size in it, so the person gives one known length. It is right only on the flat face where that length is. The person can move each point, and the lines can be saved as SVG.
- T11.9 Help for bug bounty work. **open, not decided.** Ask the friend who had the idea what is missing. Needs T11.2 first.
- T11.10 3D objects with Blender. **open, not decided. Somebody asked for it:** a 3D artist who tried Anukri and lets another agent (Antigravity) make Blender files and save them in other formats.
  Blender can run a script without its window (`blender --background --python`), so Anukri does not need a big new part. As a finished feature it needs T11.2, because the script can do everything on the computer.
  **Trial done 2026-12-28: yes for `qwen3.8:27b`, no for `qwen3.5:9b` and `qwen3.5:4b`.** With a fixed frame around its script, the big model made 10 of 10 simple objects right, 8 of them at the first try. The numbers are in [model tests](model-tests.md#3d-objects-with-blender).
  What a build needs, from the trial:
  - A frame that empties the scene, saves and exports, so that the model writes only the shape.
  - A check of the result (size, open edges, number of objects) that goes back to the model, and a picture for the person. A script without an error can still make a broken object.
  - Its own way to show errors. Blender from the Microsoft Store is not on the PATH as `blender`. It starts as `blender-launcher`, which waits and gives the exit code, but passes no text on. A script that breaks still ends with code 0, unless `--python-exit-code` is set.
  - A better way for large files out of the scratch copy. `.blend`, `.glb`, `.fbx` and `.stl` files come back with the same bytes, also above 2 MB, because that limit is only for new files of the person that go in. But `git apply` gets very slow: a 25 MB file took 64 seconds, one check of a real 43 MB `.blend` took 74 seconds, and a 100 MB file failed at the limit of 120 seconds.
  - A word to the person in two cases. A new `.blend` above 2 MB that is not in git yet is not in the copy, and a file with the same name cannot come back. And a `.blend` that `.gitignore` names is lost without a word when the changes are applied.
  As a finished feature it is a plugin through MCP (T11.6): there are MCP servers for Blender already, and they work in the open Blender window. The trial goes without MCP, because in both ways the model writes the script, and that is the part we do not know.
- T11.11 Packs for other artists and for builders. **open, not decided.** After T11.7, and only when somebody asks for one.

**From the check of our words and our place among other apps, 2026-12-28**

- T11.12 The source check promised more than it did. **mended 2026-12-28, released in 0.2.0.**
  A long quotation with 930 bar in place of 330 bar gave no warning, because half of its pieces were enough. Now a quotation must be there word for word. The guide and `how-it-works.md` say what the check can and cannot do.
- T11.13 Look up each number that has a source, and warn at its mark. **built 2026-12-28, released in 0.2.0.** For answers and for documents in the drafts ([measured](model-tests.md#the-source-check)).
  Open: number words in other languages than English ("zwanzig"), units (330 bar and 330 MPa look the same to it), and links to web pages.
- T11.14 "Check a text": a person pastes a text from anywhere, and Anukri shows the closest page of their files for each sentence, or says that it found none. **built 2026-12-28, released in 0.2.0.** On the Drafts page and in a workspace, up to 40,000 characters. The person judges the meaning, not the model (see T5.5).
- T11.15 New main words, with the proof first: "Don't take my word for it." **done 2026-12-28 in the website, the README and the guide, not online.** Open: the short text on GitHub, the film (it still ends with "Your documents stay home.", which stays true), and a look by the maintainer.
- T11.16 A new main picture in the README, with the rental contract. **done 2026-12-28.**
- T11.17 The small models often name no source. **mended 2026-12-28, released in 0.2.0.** The app now finds the passage with the same numbers and the same words, and names it. In the contract exam, 735 of 1,017 numbers and quotations name a source, and 434 without this help ([measured](model-tests.md#the-source-check)). The rest is shown as "without a source".
- T11.18 A source mark in a draft was plain text. **mended 2026-12-28, released in 0.2.0.** It opens the page under the draft, on the same sheet.
- T11.19 An exam of our own like the one of Stanford ([the paper](https://arxiv.org/abs/2405.20362)). **done 2026-12-28 with 200 questions about 40 real contracts ([result](model-tests.md#the-source-check)).** Open: a person has to read the grades before we say the number in public. The check does not see a wrong meaning: it warned at 1 of 9 wrong answers.
- T11.20 A small model wrote the internal number of a draft into its answer. **mended 2026-12-28, released in 0.2.0.** The app takes it out.
- T11.21 Two dollar amounts in one paragraph turned into a formula, and the source mark between them was lost. **mended 2026-12-28, released in 0.2.0.** On the screen and in a saved PDF.
- T11.22 The check took 12,000 for 12, and compared 2,287,500 part by part, so a wrong large number could pass. **mended 2026-12-28, released in 0.2.0.** Found with the contract exam.
- T11.23 A check of the meaning, for example "unless" that became "if". **open, not decided.** In the exam this was the usual mistake. It needs a model as judge, and small ones did not help before (T5.5), so try it on the 200 graded answers first.
- T11.24 The same exam for `qwen3.8:27b`. **done 2026-12-29.** Grading `qwen3.5:4b`, and a person who checks the grades of the other two: **open.**
- T11.25 A false alarm: the model writes that a contract has no "warranty period", and the check said that these words are not in the source. **mended 2026-12-29, released in 0.2.0.** 24 false alarms less in 600 exam answers, and no right warning lost. Only the usual English forms are known. Another form or language can still get a needless warning.
- T11.26 A llama.cpp with several models has the search model, but was not started to search with it, and reading a document failed with "501 Not Implemented". **mended 2026-12-30, released in 0.2.0.** Anukri now takes the next place that can search (Ollama, or a second llama.cpp), and if there is none, it says what to change. Tried with a real llama.cpp that has one model. Not tried with one that has several.
- T11.27 A second server that only searches cannot have a key: Anukri asks for a key only for the main address. **open, not decided.** Found with a company server that runs the search on its own.
- T11.28 The first start and Settings said nothing when the search model was there but refused to search. **built 2026-12-30, released in 0.2.0.** Both now try one real search, and say if it works, where it runs, or what to change. Seen in the real app, with a pretend llama.cpp of several models. The try loads the search model, so a server that keeps one model at a time answers the next question slower.
- T11.29 In a low window, a card under the models pushed the title of the first start off the page. **mended 2026-12-30, released in 0.2.0.** The list of models gives way and scrolls.
- T11.30 When a server on this computer does not say how large its models are, the first start chose the last one. **mended 2026-12-30, released in 0.2.0.** It takes the first.
- T11.31 Long work stops at 32 steps. A person asked about two PDF files of more than 100 pages with `muse-glimmer:30b`, and each "continue" stopped again. **built 2026-12-30, released in 0.2.0.** Anukri goes on by itself. The pages that were read become work notes and leave the prompt, and the limit is 2,000 steps, only for a fault. Measured with `qwen3.8:27b`: one question, 240 pages, 8 of 8 rules with the right pages in three runs, 14.6 to 24.6 minutes. `qwen3.5:9b` (2026-12-31) reads all 240 pages in 22.2 minutes, but it cannot compare the two files and says so. The test with `muse-glimmer:30b` is dropped: the maintainer decided on 2026-12-31 that `qwen3.8:27b` stands for it. Still to do: a test with the real LM Studio and llama.cpp, and the person who reported it tries again in the week of 2027-01-04. Made to happen again in the real app with `qwen3.8:27b`: 240 pages needed 87 steps and two times "continue". The limit is ours and not the model's.
- T11.32 The summary of a long chat loses facts. It gets only the start of each tool result: 5,703 of about 8,900 characters in the test, so the last page or more of each read is missing. A list that the model had read then stood there as "not found". Inside one answer there is no summary at all. **built 2026-12-30, released in 0.2.0.** Work notes for each chat, taken from whole pages, and a list of the pages that were read, which the app writes itself. The summary now has only what was said.
- T11.33 The line "Stopped at the limit of 32 steps" is small, and it does not say what to do. **built 2026-12-30, released in 0.2.0.** A card under the answer in plain words, with a button to go on and an X, and a message at the top right only when the person is in another place of the app.
- T11.34 One tool that goes through a whole document in parts and brings back notes with page numbers. **open, not decided.** T11.31 is measured since 2026-12-31: good enough with a 27B model. A 9B model has the facts in its notes and cannot compare two documents, and this tool could do that step for it.
- T11.35 When Anukri is closed in the middle of an answer, the answer stays marked as "running" for good, and the chat says nothing. **built 2026-12-30, released in 0.2.0.** The next start marks it as closed, and the chat has the card with "Keep going".
- T11.36 A new chat in a workspace can use the work notes of an earlier chat. **built 2026-12-30, released in 0.2.0.** It opens them with the tool `read_work_notes`.
- T11.37 The lines for tools in a chat. After a stop at the limit, calls that never ran show a turning circle for good (4 in each of two stopped answers, seen in the real app 2026-12-30). Many lines in a row say the same, and none says which pages were read. **built 2026-12-30, released in 0.2.0.** One line for each document with its page count, and one circle at most.
- T11.38 Backup, and moving to another computer. There is none today. Copying `anukri.db` by hand while Anukri runs loses the newest messages. Idea: one `.zip` with a clean copy of the database, the stored files, and the chats and notes as Markdown to read. Models, server keys and linked folders are not in it. **open, needs its own design, not decided if before or after the release.**
- T11.39 An add-on that helps to solve mathematics problems. Planned by the maintainer, 2026-12-30. **open, needs its own design.** It can use the work notes of T11.32.
- T11.40 Source marks go up to [999]. A chat that reads more than about 1,000 different pages gives out higher numbers, and the page does not make marks of them. **open.** Numbers of pages that the model never saw are used again since T11.31, so it needs a very long chat now.
- T11.41 The page froze while the model thought for long: it drew the whole thought again for each word. **mended 2026-12-30, released in 0.2.0.** Found with T11.31. The page now takes the words together, about 12 times a second, and draws only the last lines of a thought that is still running.
- T11.42 An answer said "I've read both documents in full", and Anukri had read 24 of 240 pages and searched the rest. The rules were right, the sentence was not. **open.** The prompt now asks for the truth here. A check without a model is possible, because Anukri has the list of pages.
- T11.43 A source mark stood in the middle of a page number: "p [11]. 7". Anukri took the full stop in "p." for the end of a sentence. **mended 2026-12-30, released in 0.2.0.** Found with T11.31, but older. The same for "Fig. 2" and "no. 3".
- T11.44 An answer was lost. The model wrote its whole table together with a tick in its plan, and then "I gave the full answer above". The page shows only the last message, so the table was nowhere. **mended 2026-12-30, released in 0.2.0.** Found with T11.31, but older. Such a text is now part of the answer, also for copy and Word. Short remarks between two steps are still not shown after the end: **open, not decided.**
- T11.45 When the model server went away in the middle of long work, the only button was "Ask again", which starts from the first page, and the steps were gone from the page. **mended 2026-12-30, released in 0.2.0.** Seen for real in a test of T11.31. Now the steps stay, and the button is "Keep going".
- T11.46 A line under the message box of a chat: "AI can make mistakes. Please double-check." **built 2026-12-31, released in 0.2.0.** It is not on the start page, where there is no answer yet.
- T11.47 Right-click menus. The web view's own menu, with "Reload" and "Print", showed almost everywhere, and the menu of a chat opened at its three dots and not at the pointer. **built 2026-12-31, released in 0.2.0.** The web view's menu is off in the whole window. Each row opens its menu at the pointer, the rest of the side bar has one of its own, text fields have Cut, Copy, Paste and Select all, and marked words have Copy. The spelling proposals of the web view's menu went with it. Test: `scripts/e2e/right-click.mjs`.
- T11.48 The list in the side bar. **built 2026-12-31, released in 0.2.0.** Chats and workspaces are 13 px and not 14 px, in rows of 28 px and not 32 px. The heading "Workspaces" is gone, and the workspaces stand above the pinned chats, or they would look pinned.
- T11.49 An overview, real tabs and Share at the right of a chat. **built 2026-12-31, released in 0.2.0.** The first version, one panel with four fixed tabs, was built the same day and its look was not accepted; this one was agreed on as a clickable version first. The overview shows only what the main screen does not: the folder, instructions and notes of the workspace, the plan, the documents with a strip of their pages, and the outputs. The tabs open with "+" and close with an X; they stand left, right, above or below, fill the page, or are in a window of their own, where the main window keeps the only state (`services/ownWindow.ts`, `core/window.rs`). A source mark opens its document in a tab, at the words that prove the claim. A new draft waits as a tab with a dot. "Share" takes the place of "Save as Word": the last answer or the whole chat, as a copy, Word, PDF or Markdown. The two cards above the message box are gone. With it, the head of a chat and the message box fit the smallest window, and a long time reads as "24 min" and not as "1476 s". Tests: `scripts/e2e/side-panel.mjs`, `tabs`, `docs` and `wholeChat` in `scripts/checks`.
- T11.50 A PDF had dark page margins when the app was dark. The web view has its own dark ground since T9.98, so that the start does not flash, and the print showed it. **mended 2026-12-31, released in 0.2.0.** Found with T11.49, but older.
- T11.51 The button of the overview was missing in a chat without a plan, files or a workspace, so nobody could find the overview. **mended 2026-12-31, released in 0.2.0.** The button is now in every chat, also on the start page and in an incognito chat. An empty overview opens only on a click, and says what comes there. Test: `scripts/e2e/side-panel.mjs`.
- T11.52 An incognito chat turned the whole app dark, also in the light theme. **mended 2026-12-31, released in 0.2.0.** It now keeps the theme of the person, and is a little darker and grayer in both. With it: a "z" of the sleeping cat stays with the cat when the message box changes its width. Test: `scripts/e2e/side-panel.mjs`.
- T11.53 In a contract with numbered clauses, the model takes the clause for the source: for clause 2.2 it writes source 2. Found 2026-12-31 with `qwen3.8:27b` and a contract of 18 pages: at least one wrong mark on a number in 9 of 20 answers with the build of 2026-12-30, and in 5 of 8 with the new one, so it is not new. Anukri warns about each such number, but a sentence without a number gets no warning. Idea: call the sources something that no document has, and measure it with the contract exam. **open, after the release.**

## Left out on purpose

- R1.9 WebView2 opens one connection to Microsoft at start. No app setting stops it. The [setup guide](setup-guide.md#what-leaves-the-pc) explains it.
- R1.13 Only the words of a video are read, not the picture. Videos in a linked folder are left out, because reading a folder of them can take hours.
- R1.22 Only the first 2,000 characters of a very long question are used to search the documents.
- T5.5 No second model that judges the answers. In our test, checking and trying again did not raise the score; tools did. Measure it first if it comes back.
- T7.9 No button that shortens a long chat. Older messages are summarized by themselves.
- T8.22 No own greetings, no own words for the "ways to begin" buttons, and no own order of the start page.
- T9.11 The app identifier `com.anukri.app` ends in `.app`, which is a problem only on macOS. Changing it moves everyone's data folder. Decide when a macOS build is made.
- T10.26 Anukri on a Mac, in parts. Looked up 2026-12-29, nothing is built yet. **All open, after the release** (decided 2026-12-29: Windows first). A friend of the maintainer can test on a Mac with an M5 Pro. The build recipe, the memory check and the test steps are written but not tried. They wait in `anukri-mac-parts.patch`, next to the project folder.
  - (a) A test build. No Mac is needed: GitHub lends Mac computers to public projects for free (3 processor cores, 7 GB of memory). First find out if the core compiles there, because nobody has tried.
  - (b) The parts that only Windows has today: the engine (llama.cpp has a program for Apple chips), the graphics and disk check, pictures of PDF pages and videos, saving as PDF, the microphone and the voice pack, and server keys.
  - (c) The signature. Apple's program costs 99 dollars a year. Without it, people must allow the app by hand in the settings of the Mac. Apple describes a Mac for the certificate request. OpenSSL may do it too, but we have not tried that.
  - (d) A test by a person on a real Mac with 24 GB of memory or more. The lent computers are too small for the models, and nobody sees how the app feels there. A borrowed Mac or a tester with one is enough at first.
- T9.17 The code map does not list who calls what. `grep_files` answers that, and a wrong link is worse than none.
- Computer use (the model moves the mouse). Small local models are not reliable enough for it, and a wrong click does harm.
- A free terminal for the model. It has no shell, on purpose (`permission.rs`). In a linked folder it runs programs in a copy. It asks before the first test or build in each chat (T11.1).
- Reading handwriting in Indian scripts. No model we tried can do it ([model tests](model-tests.md)).
- Dropped for good: driving other companies' agents, choosing between them, and scoring them.
- Dropped for good: Unlimited-SVG. It turns a picture into lines, and does not draw from words.
