<div align="center">
  <img src="public/anukri-mark.svg" alt="The Anukri logo: two eyes, one open and one asleep" width="112" height="112" />
  <h1>Anukri</h1>
  <p><strong>Don't take its word for it. Anukri lets a language model on your own computer read your documents with you, shows you the page behind its answers, and warns you when a number is not there.</strong></p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png" />
  <img src="docs/screenshots/chat-light.png" alt="Anukri answering a question about a rental contract, with the contract open in a tab beside it at the marked sentence, and a question mark on each number that is not in the source it names" />
</picture>

## What it is

Anukri is a desktop app for people who write from documents, and who may be asked "where does it say that?"
You ask a question about your contracts, manuals or reports, and the answer tells you which file and which page it came from.
Then you write something new from them, and when you save it as Word, Markdown or PDF, the list of sources goes with it.

Anukri is not an AI itself, but a harness, which is the program around a language model.
It finds the passages that fit your question, gives them to the model that runs on your computer, and then looks at what the model did with them.

## Why one more?

There are many good apps to chat with a model on your own computer, and several of them show sources too.
Anukri is for the moment after the answer, when you have to decide if you can use it:

- **It looks up what the model says.** Each number and each quotation before a source mark is searched in that source, without a model, and you get a warning when it is not there.
- **It finds the page that the model forgot to name.** Small models often leave the source out, so Anukri looks for the passage with the same numbers and the same words, and names it. Where none fits, it says so.
- **It checks texts from other apps too.** Paste a letter, a report or an answer from ChatGPT, and Anukri shows you the closest page of your own files for each sentence, and what is not there.
- **The proof goes with your text.** Drafts are looked up too, and a saved Word file ends with a list of the sources it names.

It does not understand the sentence, so it cannot see when a model says something else with the right numbers. In our exam with real contracts, that was the usual mistake.
That is why the page is one click away, and why we ask you to read it. [How the check did in our tests](docs/model-tests.md#the-source-check).

You can see more of it on [anukri.com](https://anukri.com), where the [guide](https://anukri.com/guide/) has a page for each topic.

## Get it

You need Windows 11, and between 6 and 20 GB of free space, because the model lives on your computer too.
Windows 10 may work as well, but we have not tried it.

1. Download the installer from [anukri.com](https://anukri.com) or from [the releases](https://github.com/keiken-shin/anukri/releases), and open it.
2. If Windows shows a blue window that says "Windows protected your PC", click **More info** and then **Run anyway**.
   Windows often says this about a new app without a paid certificate, and Anukri has none yet, so please take the installer only from these two places.
3. The first time you open it, a cat paints your way in and asks four short things: your name, the look, the model, and how much Anukri may help.
   On the page about the model, click **Set it up**, and Anukri gets a model that fits your computer together with the program that runs it.

<img src="docs/screenshots/first-start.jpg" alt="The end of the first start: a painted evening with a sun, hills and a small house, and the cat of the logo that waits for you" />

**The model.** Anukri looks at your graphics card, your memory and your disk, and offers the best model that they can hold.
A larger model names its sources more often, and [our tests](docs/model-tests.md#the-source-check) show by how much.
The download is between 4 and 18 GB, and you can choose a smaller one, stop it, and go on later.
Without a strong graphics card it works too, if the computer has at least 12 GB of memory, but the answers are slow, and Anukri says so before the download.

**Your own models.** If you run models already, Anukri can use [Ollama](https://ollama.com), LM Studio, llama.cpp, or another server that speaks the OpenAI format, on your own computer or on one shared server for a whole team.
[The setup guide](docs/setup-guide.md) says how.

**New versions.** Once a day Anukri asks GitHub if there is a newer version, and tells you above **Settings** when there is one.
You decide when to get it and when to restart, and your chats, documents and models stay as they are.
An update must carry the signature of the maker, or Anukri refuses it.

## What you can do

**Documents**

- Add PDF, Word, Excel, text and Markdown files to a workspace or a chat.
- Add videos and recordings. Anukri listens to them on your computer, and a source plays from the moment the words were said. This needs a voice pack, which the app gets once when you ask for it (up to 1.3 GB).
- Talk instead of type. The microphone in the chat box writes what you say, on your computer, with the same voice pack. You read it before you send it, and the sound is not kept.
- Scanned PDFs and handwritten pages are read page by page, by the chat model itself when it can see pictures.
- Link a folder to a workspace. The files are read in place, and only an edit that you approve changes them.
- "Sync now" picks up new and edited ones.
- Long documents are not sent whole. They are cut into passages, and only the passages that match each question go to the model.
- A question about hundreds of pages goes on by itself until the end. Anukri writes down what it found and on which page, so it does not start again, and you can read and change these work notes.
- Matching uses both meaning and rare shared words, so a part number or a valve name is found even when the wording differs.
- A claim in an answer or a draft can carry a numbered source. Click it to see the passage with the closest sentence marked, and to open the file at that page.
- Numbers and quotations with a source are looked up in it, in answers and in drafts. What is not there gets a warning, and an answer that names no source says so.
- "Check a text", on the Drafts page and in a workspace, does the same for a text that you paste.
- Share an answer or the whole chat as a copy, a Word file (real headings, lists and tables), Markdown, or PDF. There is no link on the web.

**Workspaces and notes**

- A workspace keeps the chats, files, instructions and notes of one piece of work together.
- When you make one, you choose: shared (it uses and adds to what the app knows) or isolated (nothing comes in, nothing goes out).
- Chats and workspaces that are done can go to the archive. Nothing in it is deleted.
- New chats in a workspace see short summaries of the earlier ones.
- Your notes go into every chat, so you never have to say things twice: who you are, and where your work stands. You write them, press "Remember this" under a message, or let Anukri note things down as you talk. You can undo each automatic one. Each has a size limit, and an older version can be restored.

**Everything else**

- An overview of each chat: the plan, the documents with the pages that were read, and what was made. You can tick, change and add steps of the plan.
- Tabs beside the chat for sources, drafts, files, work notes and the graph. They stand at any side, or in a window of their own.
- Personas, so a chat can start with the voice and rules you set.
- A knowledge graph that fills itself with the names, decisions and next steps from your chats. A new chat gets the parts that fit its question.
- Long chats do not forget their start: older messages are summarized when they no longer fit.
- An incognito chat is in no list, no notes and no graph, and it is deleted with its files when you end it or close the app.
- With the web on, the model can search, open links, and read what is said in a YouTube video.
- Drafts for longer pieces: they open in a tab beside the chat, you can edit them by hand, and every version is kept.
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

Anukri is early, and these are the limits that we know today:

- We tried it on several Windows 11 computers with an NVIDIA graphics card. Other computers are not tried enough yet, so [tell us](https://github.com/keiken-shin/anukri/issues/new/choose) how it goes on yours.
- The installer has no Windows certificate yet, so Windows can show a warning.
- Anukri's own engine and the voice pack work on Windows computers with an Intel or AMD processor only.
- Without a graphics card, answers are slow: even the smallest model needs about half a minute before the first word.
- If the document search fails (for example while Ollama is still starting), the app tries again, and then the answer says the documents could not be searched this time. Ask again.

## Build it from the source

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
To build the Windows installer, run `npx tauri build`. To set up a team with one GPU server, see [the setup guide](docs/setup-guide.md).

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

## Read more

- [The website](site/): the walk, the guide and the film. `npm run site` builds it, and `npm run site:check` tests it in a real browser.
- [The plan](docs/plan.md): every open task, and what we left out on purpose.
- [How Anukri works](docs/how-it-works.md): for people who change the code.
- [Model tests](docs/model-tests.md): which models we tried, and how well they did.

## The name

Anukri is Sanskrit, अनुकृ (*anukṛ*). It has two parts:

- *anu* (अनु): after, alongside.
- *kṛ* (कृ): to do, to make.

We read it as: first the intent, then the doing.
You decide what you want, and Anukri works alongside you.

The [Monier-Williams Sanskrit-English dictionary](https://www.sanskrit-lexicon.uni-koeln.de/scans/MWScan/2020/web/webtc/getword.php?key=anukf&filter=deva&transLit=slp1) (page 31) gives the whole word as "to do afterwards, to follow in doing; to imitate, copy; to equal; to requite; to adopt".
So in everyday Sanskrit it often means "to imitate".
Our reading goes back to its two parts, and to the first sense in the dictionary.

## The logo and the cat

The logo is two eyes: one sleeps, and the other is open for you.
They are also a dot and a dash, which is the letter A in Morse code.

<img src="docs/design/logo/anukri-cat.svg" alt="The Anukri cat on a book, drawn with one line" width="112" height="112" />

The eyes belong to a cat, and the cat is the face of Anukri.
It is drawn with one line, which is your book first and then becomes the cat.
Cats stay home, and so do your documents: Anukri works on your own computer while others moved to the cloud.

`npm run logo` makes the app icons from [the eyes](public/anukri-mark.svg), and the installer pictures with [the cat](docs/design/logo/anukri-cat.svg).

## Help to build it

You can help, also without writing code: try Anukri on your computer, and tell us how it went.
[CONTRIBUTING.md](CONTRIBUTING.md) says how to start, and [TESTCASES.md](TESTCASES.md) has a list to go through.
A short start for using the app is in [USAGE.md](USAGE.md).

## License

Anukri is licensed under the [Apache License 2.0](LICENSE).
You may use it, change it and share it, also in a product you sell.
The license does not cover the name Anukri or the cat logo (section 6).

The libraries inside the app keep their own licenses. They are listed in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt), which `npm run licenses` makes.
