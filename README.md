<div align="center">
  <img src="docs/design/logo/anukri-cat.svg" alt="The Anukri logo: a cat on a book, drawn with one line" width="112" height="112" />
  <h1>Anukri</h1>
  <p><strong>An open source harness that lets a language model on your own computer read your documents with you, and help you write from them.</strong></p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png" />
  <img src="docs/screenshots/chat-light.png" alt="Anukri answering a question about a 60-page maintenance manual, with the cited page open beside the answer" />
</picture>

## What it is

Anukri is a desktop app for working with confidential documents on language models you run yourself.
You ask questions about long manuals, specifications and reports, and the answer says which file and page it came from.
Then you write new documents from them and save the result as Word, Markdown or PDF.

One button gets a model that fits your computer, and nothing else must be installed.
Or Anukri talks to the program that runs your models already: [Ollama](https://ollama.com), LM Studio, llama.cpp, or another server that speaks the OpenAI format, on your own computer or on one shared server for a whole team.
Your chats and documents stay in a database on your computer.

The first time you open it, a cat paints your way in and asks four short things: your name, the look, the model, and how much Anukri may help.

<img src="docs/screenshots/first-start.jpg" alt="The end of the first start: a painted evening with a sun, hills and a small house, and the cat of the logo that waits for you" />

## The name

Anukri is Sanskrit, अनुकृ (*anukṛ*). It has two parts:

- *anu* (अनु): after, alongside.
- *kṛ* (कृ): to do, to make.

We read it as: first the intent, then the doing.
You decide what you want, and Anukri works alongside you.

The [Monier-Williams Sanskrit-English dictionary](https://www.sanskrit-lexicon.uni-koeln.de/scans/MWScan/2020/web/webtc/getword.php?key=anukf&filter=deva&transLit=slp1) (page 31) gives the whole word as "to do afterwards, to follow in doing; to imitate, copy; to equal; to requite; to adopt".
So in everyday Sanskrit it often means "to imitate".
Our reading goes back to its two parts, and to the first sense in the dictionary.

## The logo

The logo is one line.
First the line is your book, and then it becomes a cat.
Cats stay home, and so do your documents: Anukri works on your own computer while others moved to the cloud.
One eye sleeps, and the other is open for you.

When the logo is very small, only the eyes are left.
They are a dot and a dash, which is the letter A in Morse code.

`npm run logo` makes all app icons from the two drawings, [the cat](docs/design/logo/anukri-cat.svg) and [the eyes](public/anukri-mark.svg).

## What you can do

**Documents**

- Add PDF, Word, Excel, text and Markdown files to a workspace or a chat.
- Add videos and recordings. Anukri listens to them on your computer, and a source plays from the moment the words were said. This needs a voice pack, which the app gets once when you ask for it (up to 1.3 GB).
- Talk instead of type. The microphone in the chat box writes what you say, on your computer, with the same voice pack. You read it before you send it, and the sound is not kept.
- Scanned PDFs and handwritten pages are read page by page, by the chat model itself when it can see pictures.
- Link a folder to a workspace. The files are read in place, and only an edit that you approve changes them.
- "Sync now" picks up new and edited ones.
- Long documents are not sent whole. They are cut into passages, and only the passages that match each question go to the model.
- Matching uses both meaning and rare shared words, so a part number or a valve name is found even when the wording differs.
- Every claim in an answer can carry a numbered source. Click it to see the passage with the closest sentence marked, and to open the file at that page.
- Save any answer as a Word file (real headings, lists and tables), Markdown, or PDF.

**Workspaces and notes**

- A workspace keeps the chats, files, instructions and notes of one piece of work together.
- When you make one, you choose: shared (it uses and adds to what the app knows) or isolated (nothing comes in, nothing goes out).
- Chats and workspaces that are done can go to the archive. Nothing in it is deleted.
- New chats in a workspace see short summaries of the earlier ones.
- Your notes go into every chat, so you never have to say things twice: who you are, and where your work stands. You write them, press "Remember this" under a message, or let Anukri note things down as you talk. You can undo each automatic one. Each has a size limit, and an older version can be restored.

**Everything else**

- Personas, so a chat can start with the voice and rules you set.
- A knowledge graph that fills itself with the names, decisions and next steps from your chats. A new chat gets the parts that fit its question.
- Long chats do not forget their start: older messages are summarized when they no longer fit.
- An incognito chat is in no list, no notes and no graph, and it is deleted with its files when you end it or close the app.
- With the web on, the model can search, open links, and read what is said in a YouTube video.
- Drafts for longer pieces: they open beside the chat, you can edit them by hand, and every version is kept.
- Diagrams: ask for steps, a mind map or a timeline. Anukri draws it, you can change its text by hand, and copy the picture into Word or PowerPoint.
- Code highlighting and LaTeX in answers.
- Light, dark and system themes, and three accent colors: Neel (indigo, the default), Peacock and Graphite.
- `Ctrl+N` starts a new chat and `Ctrl+K` searches (`Cmd` on a Mac). All shortcuts are in Settings, under Shortcuts.

## Privacy

- Chats, documents and settings are stored on your computer only.
- You can delete all chats, all files, all drafts, all notes, or everything at once, in Settings, under Privacy and data.
- The model runs on the server you set in Settings.
- Web search is off until you turn it on in a chat. When it is on, the search words go to DuckDuckGo, and a link that is read is fetched from its own site.
- New models come in only when you ask for one, and nothing of yours is sent. For Anukri's own engine they come from huggingface.co, and the engine from github.com. With Ollama they come from ollama.com.
- Once a day, Anukri asks GitHub if there is a newer version. Nothing of yours is sent, you decide when to get it, and you can turn it off in Settings, under About Anukri.
- There is no telemetry. The fonts are bundled with the app, so they are not fetched from the internet.
- A security policy stops the screen from loading anything from the internet. A picture link in an answer stays a link.
- The screen runs on Microsoft WebView2. Its update checks and reports are turned off, but at start it still downloads the Windows Microsoft account's profile and picture from `substrate.office.com`. No Anukri data is sent. See [the setup guide](docs/setup-guide.md#what-leaves-the-pc).

## Status

Anukri is early.
It is being prepared for a first team that moves from Open WebUI to a local model.

Known limits today:

- Anukri's own engine and the voice pack work on Windows computers with an Intel or AMD processor only.
- Without a graphics card, answers are slow: even the smallest model needs about half a minute before the first word.
- If the document search fails (for example while Ollama is still starting), the app tries again, and then the answer says the documents could not be searched this time. Ask again.

- [The website](site/): the walk, the guide and the film. `npm run site` builds it, and `npm run site:check` tests it in a real browser.
- [The plan](docs/plan.md): every open task, and what we left out on purpose.
- [How Anukri works](docs/how-it-works.md): for people who change the code.
- [Model tests](docs/model-tests.md): which models we tried, and how well they did.

## Getting started

You need:

1. [Node.js](https://nodejs.org) 24 or newer.
2. [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.
3. A model. The first start gets one for you: click **Set it up**.
   If you use [Ollama](https://ollama.com) already, Anukri finds its models. You can also get them by hand:

   ```bash
   ollama pull qwen3-embedding:0.6b
   ollama pull <a chat model, for example qwen3.5:9b>
   ```

Then:

```bash
git clone https://github.com/keiken-shin/anukri.git
cd anukri
npm install
npm run tauri
```

`npm run tauri` starts the app in development mode.
To build the Windows installers, run `npx tauri build`. To set up a team with one GPU server, see [the setup guide](docs/setup-guide.md).

If the models run on another machine, open Settings, then Models.
Anukri finds the servers on your own computer by itself. For another machine, type its address.
More about this is in [the setup guide](docs/setup-guide.md#other-model-servers).

### Where your data is

The database is a single SQLite file, `anukri.db`, in the app's data folder (on Windows, `%APPDATA%\com.anukri.app`).
Installs from before the rename, when the app was called Verdant, are moved there on the first start: the `com.verdant.app` folder becomes `com.anukri.app`, and `verdant.db` becomes `anukri.db`.
Set `ANUKRI_DATA_DIR` to run the app on another folder, for example a copy of your data.

## Built with

- Tauri 2 and Rust (Tokio, rusqlite) for the desktop core, the agent loop and document search.
- React 19, TypeScript and Tailwind CSS 4.
- shadcn/ui on Radix for the controls, our own icons, React Flow for the graph, Mermaid for diagrams.
- Atkinson Hyperlegible Next, Source Serif 4, Baloo 2 and IBM Plex Mono, bundled.
- SQLite for chats, documents and their vectors.

## Help to build it

You can help, also without writing code: try Anukri on your computer, and tell us how it went.
[CONTRIBUTING.md](CONTRIBUTING.md) says how to start, and [TESTCASES.md](TESTCASES.md) has a list to go through.
A short start for using the app is in [USAGE.md](USAGE.md).

## License

Anukri is licensed under the [Apache License 2.0](LICENSE).
You may use it, change it and share it, also in a product you sell.
The license does not cover the name Anukri or the cat logo (section 6).

The libraries inside the app keep their own licenses. They are listed in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt), which `npm run licenses` makes.
