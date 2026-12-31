# Tests

How we know that Anukri works, what makes a good test, and what a person must still try by hand.

## Run all tests

```bash
npm run build          # checks the types and builds the screen
npm run check          # small checks of the screen code
cd src-tauri
cargo test --lib       # all tests of the core
```

| Where | What it tests |
|---|---|
| `src-tauri/src/**`, at the end of each file | The core: documents, search, sources, notes, drafts, what a model may do |
| `scripts/checks/*.check.ts` | Small rules of the screen |
| `scripts/e2e/` | The real app with a real model. It takes minutes, and it needs a model server. Name another model with `E2E_MODEL` and `E2E_ENDPOINT` |
| `scripts/gate/` | How good a model is. The results are in [model tests](docs/model-tests.md) |

The scripts in `scripts/e2e` and `scripts/gate` need the app from `npm run app:debug`.
Set `ANUKRI_DATA_DIR` to an empty folder first. Without it, they work on your own chats.

A few tests of the core are marked `#[ignore]`, because they need a model, a microphone or a video.

## What makes a good test

1. **It can fail.** Break the code on purpose, and see the test go red. A test that stays green proves nothing.
2. **It comes with the fix.** Each fixed mistake gets a test that fails without the fix.
3. **Its name says what must be true,** for example `a_secret_never_becomes_a_note`.
4. **It tests the door and not only the lock.** If a function decides what is allowed, also test that the command really asks it.
5. **It checks a result that a person would notice,** and not how the code is written inside.
6. **It needs nobody else.** No internet, no model, no fixed folder, and it cleans up after itself.
7. **Its documents are invented.** Never a real name, a real letter or a real patient.

On 2026-12-25 we broke 23 places on purpose. The tests caught 17, and the other six have a test now.

## Try it by hand on a new computer

Use documents that you do not mind showing to others.
Write down your Windows version, your graphics card, your memory, the version of Anukri and the model.

**Start**

- [ ] The installer runs, and Anukri opens.
- [ ] The first start asks for your name, the look, the model and how much Anukri may help.
- [ ] Click **Set it up**. The progress moves. Stop it once, and go on. It ends with a model that answers.
- [ ] In Settings, under Models, remove Anukri's own engine, and set it up again.
- [ ] Close Anukri and open it again. Your name and your chat are still there.

**A new version**

- [ ] When there is one, it stands above Settings. Get it, and restart. The number in About Anukri is the new one, and your chats are still there.

**Documents**

- [ ] Add a PDF with more than 20 pages, and ask about one fact in it. The answer is right.
- [ ] Click the number of the source. The file opens at the right page.
- [ ] Add a PDF with more than 100 pages, and ask something that needs all of them. Anukri goes on by itself to the end, and the overview shows the pages.
- [ ] Ask something that is not in the file. Anukri says that it is not there.
- [ ] Add a Word file and an Excel file, and ask about each.
- [ ] Add a scan or a photo of a page. Its words are read.

**Write**

- [ ] Ask for a letter. It opens beside the chat.
- [ ] Change a line by hand, and go back to the version before.
- [ ] Save it as Word and as PDF, and open both.
- [ ] Click **Share**, and save the whole chat as Word. All questions and answers are in it.

**Voice, if you want the voice pack (up to 1.3 GB)**

- [ ] Say a sentence. The words are right.
- [ ] Add a recording, and click a source. It plays from that moment.

**Private**

- [ ] Turn the internet off after the model is there. Questions about your documents still work.
- [ ] End an incognito chat. It is in no list.
- [ ] Two workspaces, one of them isolated: a fact from one is not known in the other.
- [ ] In Settings, under Privacy and data, delete everything. Anukri starts like new.

**Look**

- [ ] Light and dark both look right.
- [ ] In a small window, nothing is cut off.
- [ ] Open the tabs, and move them to each side and to a window of their own.
- [ ] You can do all of it with the keyboard.

Then tell us with the form "I tried it on my computer", also when all went well.
