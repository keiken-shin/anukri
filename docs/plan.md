# Plan

What is still open, what we left out on purpose, and what must happen before the first public release.
This is the tracker: every open task is here, with its state.
A finished task leaves this page.

Task numbers such as `T9.22` or `R1.13` also stand in code comments and commit messages.
The old plan holds the full story of each one:

```bash
git log --oneline -- docs/specs   # find the last commit that had it
git show <commit>:docs/specs/2026-11-23-local-harness-restructure.md
```

## Before the first public release

| Task | State |
|---|---|
| Trademark check for the name and the logo | first search done 2026-12-23; the Indian register and a lawyer's opinion are open |
| Show the logo to about ten people and ask only "What do you see?" | open |
| Get the real voice pack once through the first start page | open |
| Try dictation with real voices, and with a language other than English | open |
| Try the app on a computer without an NVIDIA card. Without any graphics card, the smallest model is slow ([measured](model-tests.md)) | open |
| Try `qwen3.5:9b` on a real card with 8 GB. With the search model it needs 7.4 GB, so it is tight | open |
| Try videos other than MP4 | open |
| R1.16 Sign the installer. Without it, Windows SmartScreen warns the person | on hold, decided 2026-12-23 |

## Next

- T9.78 Compare models that read scanned pages: `glm-ocr`, PaddleOCR-VL, DeepSeek-OCR-2 and Tesseract. **open, next.**
  Try `qwen3.5:4b` and `qwen3.5:9b` too. They can see pictures, so a separate model may not be needed.
  Use the same real pages for all, some with handwriting.
  Measure the wrong words, the seconds for a page, and the memory.
- T9.79 One interface for model servers, in Rust, with two kinds: Ollama, and any server that speaks the OpenAI format (llama.cpp, LM Studio). **open.**
  The small models are good enough for it ([model tests](model-tests.md)).
- T9.80 A model download can get very slow. **open, seen 2026-12-23.**
  It fell from 6 MB a second to under 1, and was fast again after stop and go on. Anukri could do that by itself.
- T9.77 Delete the files that chats deleted before T9.76 left in the `objects` folder. **open, needs the person's yes.**
- R1.17 Measure several people at once on a team's real server. **open, needs the server.**
  On one 24 GB card, Ollama answered three people one after another: the first words came after 0.9, 5 and 10 seconds.

## Left out on purpose

- R1.9 WebView2 opens one connection to Microsoft at start. No app setting stops it. The [setup guide](setup-guide.md#what-leaves-the-pc) explains it.
- R1.13 Only the words of a video are read, not the picture. Videos in a linked folder are left out, because reading a folder of them can take hours.
- R1.22 Only the first 2,000 characters of a very long question are used to search the documents.
- T5.5 No second model that judges the answers. In our test, checking and trying again did not raise the score; tools did. Measure it first if it comes back.
- T7.9 No button that shortens a long chat. Older messages are summarized by themselves.
- T8.22 No own greetings, no own words for the "ways to begin" buttons, and no own order of the start page.
- T9.11 The app identifier `com.anukri.app` ends in `.app`, which is a problem only on macOS. Changing it moves everyone's data folder. Decide when a macOS build is made.
- T9.17 The code map does not list who calls what. `grep_files` answers that, and a wrong link is worse than none.
- Dropped for good: driving other companies' agents, choosing between them, and scoring them.
- Dropped for good: Unlimited-SVG. It turns a picture into lines, and does not draw from words.
