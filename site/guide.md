=== what | Begin | home | What Anukri is
Anukri is a desktop app for people who write from documents, and who may be asked "where does it say that?"
You ask questions about long documents, such as contracts, reports, manuals and books, and the answer says which file and page it came from.
Anukri then looks up the numbers and quotations in the source that the answer names, and warns you when one is not there.
When you write something new from your documents and save it as Word, Markdown or PDF, the list of sources goes with it.

It works with language models that you run yourself, on your own computer or on one shared server for a team.
Your chats and documents stay in a database on your computer.

It makes three promises:

- **Grounded.** A claim with a source number can be traced to a file, a page and a passage, and its numbers and quotations are looked up there.
- **Honest.** You can see what was not found, what was not checked, what the model was given, and what was left out.
- **Private.** Nothing of yours goes out, except to a model server that you set somewhere else. The web is off until you turn it on in a chat.

=== begin | Begin | door | Install and first start
You need Windows 11, and between 6 and 20 GB of free space, because the model lives on your computer too. Windows 10 may work as well, but we have not tried it.

@@soon:> The first installer for everyone, version 0.2.0, comes soon. Until then, you can build Anukri from its source: see [Build it yourself](#guide-build).@@

1. Download the installer from [this website](#get) or from [GitHub](https://github.com/keiken-shin/anukri/releases), and open it.
2. A cat paints your way in and asks four short things: your name, the look, the model, and how much Anukri may help.
3. On the page about the model, click **Set it up**. Anukri gets a model that fits your computer and the program that runs it, and you can go on meanwhile.

**If Windows shows a warning**

You may see a blue window that says "Windows protected your PC".
Click **More info**, and then **Run anyway**.
Windows often says this about a new app without a paid certificate, and Anukri has none yet.
So please take the installer only from this website or from our page on GitHub.

**Which model you get**

Anukri looks at your graphics card, your memory and your disk, and puts the best model that they can hold first.
The download is between 4 and 18 GB. You can choose a smaller one, and if you stop, Anukri goes on later from where it was.

Without a strong graphics card it works too, if the computer has at least 12 GB of memory.
It is slow then: with a document, the first word can take half a minute or more. Anukri says so before the download.

You can take the engine and its models off again in **Settings**, under **Models**. Your chats and documents stay.

**If you run models already**

Anukri finds Ollama, LM Studio and llama.cpp on your computer, and can use one of them instead.
For a server on another computer, see [One server for a team](#guide-team).

**New versions**

Once a day Anukri asks GitHub if there is a newer version, and tells you above **Settings** when there is one.
Click it to get it, and click again to restart. Your chats, documents and models stay as they are.
You can turn this off in **Settings**, under **About Anukri**. There you can also see the first start again.

=== first | Begin | cup | Your first question
1. Press `Ctrl+N` for a new chat.
2. Drop a PDF, a Word file or a spreadsheet on the message box.
3. Ask in your own words, for example "May I keep a cat?"
4. Click a yellow number in the answer. The file opens at that page, with the closest sentence marked.
5. Press `J` and `K` to go to the next source and back.
6. Press `Ctrl+S` to save the answer as a Word file.

If the answer is not in your files, Anukri says so.

=== documents | Read | books | Documents
Anukri reads PDF, Word, Excel, text and Markdown files, pictures, videos and recordings.
Put them in one chat, or in a workspace where all its chats can use them.

**How a long document is read**

There is no page limit to think about.
A long document is cut into passages, and only the passages that match your question go to the model.
The search uses the meaning and also rare shared words, so a name or a number is found even when you say it in another way.

**In a workspace, you choose for each file**

| Choice | What it does |
|---|---|
| Whole file | The whole file goes into every chat in this workspace. Good for a short file that always matters. |
| Passages | Only the passages that match each question go in. Best for long documents. |
| Only when asked | Never sent on its own. It can still be searched when you ask. |

A file can also have a short summary. You can look at it, and make it again.

**Good to know**

- Of a very long question, only the first 2,000 characters are used to search the documents.
- A JPG or PNG works in a chat, but cannot be added to a workspace yet. A PDF of photos works everywhere.

=== sources | Read | glass | Sources and proof
Every claim in an answer can carry a numbered source.
Click the number, and the page opens beside the chat with the closest sentence marked.

- `J` and `K` go to the next claim and the one before.
- "Open the file" opens the real file at that page.
- When two versions of a document disagree, the newer version comes first.

**What Anukri checks for you**

After each answer, and in each draft, Anukri looks up what stands before a source number. No model is asked for it.

- A number, such as an amount or a date, must be in that source.
- Words in quotation marks must be there word for word.
- A source number must lead to a real source.

What it does not find stands under the answer, and the mark in the text gets a question mark.
Often the number is right and only the source is not, and then Anukri says which source has it.

**When the model forgets the source**

Small models often do. Then Anukri looks for the passage that has the same numbers together with the same words, and writes its mark into the answer.
Where no passage fits, the sentence stays without a mark, because a wrong mark is worse than none.

**Check a text from somewhere else**

1. Put your files into a workspace.
2. On the Drafts page, or in the workspace, press **Check a text**.
3. Paste your letter, your report, or an answer from another app, and press **Check**.

Each sentence gets a mark that opens the closest page of your files. You see which numbers and quotations are not on it, and which sentences have no page at all.

**What it cannot check**

- It does not understand the sentence. "You may keep a cat" and "you may not keep a cat" have the same numbers, so read the page yourself.
- A number can be on the page and still belong to something else. This happens most with small numbers.
- The closest page is not always the right page. It is the place to start reading.
- A sum that the model made is on no page, and Anukri says that too.

See [How well the models do](#guide-tests).

=== scans | Read | letters | Scans and handwriting
Scanned PDFs and handwritten pages are read page by page, by the chat model itself when it can see pictures.
If yours cannot, get `glm-ocr` in Ollama, and Anukri uses it for scans.

In our tests, the smallest model read a clear English handwriting with 1% wrong letters, and a quick pen with 2%.

> Do not trust it with handwriting in Indian scripts. No model that we tried can read it, and some write fluent text that is not on the page.

=== listen | Read | radio | Recordings, videos and your voice
Add a video or a recording, and Anukri listens to it on your computer.
A source from it plays from the moment the words were said.
It hears the words of a video, and it does not look at the picture.

**Talk instead of type**

Press `Ctrl+M`, speak, and press `Enter` when you are done.
Your words are written in the message box, and you read them before you send them.
The sound is deleted when your words are written.
`Esc` stops, and throws it away.

**The voice pack**

Both need the voice pack. The app gets it once, when you ask for it (up to 1.3 GB).
It works on Windows computers with an Intel or AMD processor.
In **Settings**, under **Voice**, you choose the microphone and the language that you speak.

=== chat | Work | chair | Chats
- `Enter` sends, and `Shift+Enter` makes a new line.
- You can edit a message that you sent, and go back to the older version.
- You can stop an answer while it is written.
- `Ctrl+K` finds a chat, a workspace or a draft.
- A chat gets its name by itself. You can change it.
- Code is colored, and formulas in LaTeX are drawn.
- When a chat gets long, its oldest messages are summarized, so its start is not forgotten.

**Long work**

You can ask about files with hundreds of pages.
Anukri reads on by itself until it is done. This can take many minutes, and you can do other things in the app.
When the pages do not fit in the model's memory any more, Anukri writes down what it found, with the page numbers, and then goes on.
These are the **work notes**. You find them in the overview and in the tabs beside the chat. You can change a line, delete one, or save them as Markdown.
If Anukri stops before it is done, a card under the answer says why. **Keep going** goes on from the notes, so nothing is read from the start again.
A small model can miss a fact on a page. Before you use a long list, look at the pages it names.

**The overview**

The list button at the top right shows the overview of a chat.
You see the folder, the instructions and the notes of its workspace, the plan, the documents and what was made.
The plan is yours too: you can tick a step, change it or add one.
The strip under a document shows which pages Anukri has read. A dark mark is a page where it found something. Click the mark, and the page opens.
In a chat that has none of these things yet, the overview stays closed until you open it.

**Tabs beside a chat**

The button next to it opens the tabs: work notes, the graph, drafts, files and sources.
`+` opens one more, the X closes it, and you can drag a tab to another place.
A new tab has one search for the notes, drafts and files of the chat.
A new draft does not cover what you read. It waits as a tab with a dot.
Rest the mouse on the arrows at the end of the tabs to move them to the left, the right, the top or the bottom, or to a window of their own. A click on the arrows makes them large.
Drag the line between the chat and the tabs to give one of them more room.

**Share**

**Share** gives you the last answer or the whole chat: as a copy, or as Word, PDF or Markdown.
The list of sources goes with it. There is no link on the web, because your chats stay on your computer.

**What Anukri has in mind**

The small meter in the message box shows how many pages of room are left.
Click it to see what the model was given: the rules, your notes, the talk so far, and the passages from your documents.
It also shows what was left out, and why.

**Ways to begin**

A new chat offers four starts: summarize a document, compare two versions, turn notes into a document, and explain an error.
You choose what the start page shows: the cat, these starts, recent chats, recent drafts and workspaces.

=== workspaces | Work | home | Workspaces
A workspace is a place for one piece of work. It keeps its chats, files, instructions and notes together.
New chats in it see short summaries of the earlier ones, and can open their work notes.

When you make one, you choose:

| | What it means |
|---|---|
| Shared | Anukri already knows you here, and what it learns helps in your other chats too. |
| Isolated | It starts fresh, with notes and a graph of its own. Nothing comes in, nothing goes out. |

You can change your mind later, in the settings of the workspace.
There you also write its instructions: the goal, the voice and the limits. Every chat in it follows them.

**Archive**

A chat or a workspace that is done can go to the archive.
It is put away, not gone. Open it there to read it, or take it out again.

=== notes | Work | letters | Notes and the graph
**Notes** are the little things worth remembering, so you never have to say them twice: who you are, and where your work stands.
They go into every chat.

- Write your own on the **Notes** page.
- Press "Remember this" under a message.
- Or let Anukri note things down as you talk. You can undo each note, and you can turn this off.

Each note has a size limit, and an older version can be restored.

**The graph** shows how names, decisions and next steps from your chats connect.
It fills itself, and a new chat gets the parts that fit its question.
You can add an idea by hand, and look at the graph of one workspace or of everything that is shared.

=== drafts | Work | ink | Drafts
Use a draft for anything longer than an answer: a report, a procedure, an email, a page or a script.
It opens beside the chat.

- Ask for a change, or edit it yourself. Anukri is told which lines you changed.
- Every version is kept. Look at an old one, or show what changed.
- A draft stays, even when you delete its chat.
- Save a document as Word (with real headings, lists and tables), as Markdown, or as PDF. Code is saved as its own file.

=== diagrams | Work | paints | Diagrams
Ask for steps, a mind map or a timeline, and Anukri draws it.
Change its text by hand, and the picture follows.
Then copy the picture into Word or PowerPoint, or save it.

- A small model can draw a wrong step as neatly as a right one. Look at it before you use it.
- A document that you save still holds the text of a diagram, not the picture. Copy the picture for now.

=== folders | Work | books | A folder of your own
Link a folder to a workspace, and its files are read where they are. "Sync now" picks up new and edited ones.

You choose what Anukri may do there: **Read only** or **Can edit**.
With "Can edit", the change is made in a copy first. You see the difference and say yes or no. Only then your file changes.
Commands run without a shell. Some are allowed, some ask first, and some never run.
Tests and builds run code that lies in the folder, so Anukri asks before the first one in each chat. Say yes only for a folder that you trust.

Videos in a linked folder are left out, because reading a folder of them can take hours.

=== personas | Work | cup | Personas
A persona is a voice with rules of its own, for example a kind editor who writes short sentences and never uses a hard word.
You give it a name, a picture and instructions.
Choose one as the default, or let a workspace have its own.

=== web | Work | radio | The web
The web is off in every new chat.
Turn it on in the message box, and in that chat Anukri can search, open links, and read what is said in a YouTube video.
The search words go to DuckDuckGo, and a link is read from its own site.

=== incognito | Work | window | Incognito chats
An incognito chat is in no list, no notes and no graph.
It is deleted with its files when you end it, when you close the app, or at the next start.

=== settings | Work | key | Every setting
@@settings@@

=== shortcuts | Work | lamp | Shortcuts
@@shortcuts@@

=== models | Run it | stove | Which model fits
| Memory on your graphics card | Model | It needs, with the search model |
|---|---|---|
| 6 GB | `qwen3.5:4b` | 5.0 GB |
| 8 GB (tight) or 12 GB | `qwen3.5:9b` | 7.4 GB |
| 24 GB | `qwen3.8:27b` | 16.8 GB |

**Is a larger model better?** Yes, if your card can hold it.
We asked all three the same 200 questions about real contracts. This is how many of their numbers and quotations named a source:

| Model | By itself | With the help of Anukri |
|---|---|---|
| Large, `qwen3.8:27b` | 78 of 100 | 86 of 100 |
| Medium, `qwen3.5:9b` | 43 of 100 | 72 of 100 |
| Small, `qwen3.5:4b` | 41 of 100 | 73 of 100 |

So the large one shows you more often where something stands, and Anukri helps the small ones the most.
On a card that is too small for it, the large one is much slower. [All results](#guide-tests).

The search in documents needs one more small model, `qwen3-embedding:0.6b`. It takes 1.1 GB.
Without a graphics card it works, but it is slow: even the smallest model needs about half a minute before the first word.

**How much it reads at once**

@@tests:How long the prompt can be@@

=== team | Run it | house | One server for a team
@@setup:Setting up Anukri for a team@@

@@setup:1. The GPU server@@

**Each PC**

1. Install Anukri and go through the first start. On the page about models, click **I have my own model server**.
2. Type the name of the server and click **Connect**. Without a port, Anukri tries the usual ones. If the server asks for a key, the page asks for it too.
3. Click the chat model, then **Next**.

=== servers | Run it | lamp | Other model servers
@@setup:Other model servers@@

> llama.cpp is tested for real. LM Studio, vLLM and Jan are not tested with the real programs yet.

=== privacy | Trust | window | What goes out, and when
@@setup:What leaves the PC@@

=== data | Trust | door | Your data: copy it, delete it
Everything is in one folder on your computer: `%APPDATA%\com.anukri.app`.
The file `anukri.db` holds your chats, notes, drafts and settings, and the folder `objects` holds the files that you added.

- **Copy it.** Close Anukri and copy that folder.
- **Delete parts of it.** In **Settings**, under **Privacy and data**, you can delete all chats, all files, all drafts, or all notes and the graph.
- **Start like new.** This also deletes your workspaces, personas and settings. Your models, the voice pack and the files in your linked folders stay.

What you delete is gone for good. If you may want it back, make a copy of the folder first.

=== limits | Trust | cup | Known limits
Anukri is early. These are the limits that we know today:

- The installer has no Windows certificate yet, so Windows can show a warning. [This is what you do then](#guide-begin/if-windows-shows-a-warning).
- It is made for Windows 11, and we tried it with NVIDIA graphics cards. Other computers are not tried enough yet, and there is no Mac or Linux version to download.
- Anukri's own engine and the voice pack need an Intel or AMD processor.
- Without a graphics card, answers are slow.
- When several people ask one server at the same time, they wait for each other.
- It is not yet tested with a screen reader.
- If the search in documents fails, for example while Ollama is still starting, the app tries again. Then the answer says that the documents could not be searched. Ask again.

**Left out on purpose**

- No usage data and no crash reports.
- The model does not move your mouse. Small models are not reliable enough for it, and a wrong click does harm.
- No second model that judges the answers. In our test it did not make them better.

=== how | Under the floor | lamp | How it works
@@how:The idea@@

@@how:Four principles@@

@@how:Rules that hold@@

=== decisions | Under the floor | key | Decisions
@@how:Decisions@@

=== tests | Under the floor | glass | How well the models do
@@tests:Questions about documents@@

**The source check**

@@tests:The source check@@

**Diagrams**

@@tests:Diagrams@@

**Scans and handwriting**

@@tests:Reading scans and handwriting@@

**What makes a local model reliable**

@@tests:What makes a local model reliable@@

=== build | Under the floor | stove | Build it yourself
@@readme:Build it from the source@@

=== license | Under the floor | letters | License and parts
@@readme:License@@

**Built with**

@@readme:Built with@@
