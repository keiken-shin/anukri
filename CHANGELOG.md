# Changes

Made from the commits by [git-cliff](https://git-cliff.org). Please do not edit it by hand.

## 0.1.8 (2026-12-25)

### New

- Open on the start page
- Updates from inside the app
- One button sets up Anukri's own engine with a model that fits the computer
- Small diagrams take turns and never hold up the next page
- Soft changes between pages and panels, no flash at the start
- Connect to a model server on another computer in the first start
- Delete all chats, files, drafts or notes, or start like new
- A second llama.cpp can search the documents, so nobody needs Ollama
- Attached files stand on their own, and every one opens in the app
- Apache 2.0, and the licenses of all libraries inside the app
- Diagrams as drafts, drawn from Mermaid text, with mended labels and picture export
- One base for all model providers, and keys for servers that ask for one
- Use LM Studio, llama.cpp and other OpenAI-format servers
- Name chats by what they are about, read scans with the chat model, soft motion, and tell the model what the person changed in a draft
- The newer document comes first, and results for the small models
- A quiet new chat page with the cat, and an incognito chat
- A first start as a film, with a cat that asks four things
- A cat on a book as the new logo, and only its eyes when it is small
- Add About Anukri, and say what the name means there and in the README
- A start page with your name, changing greetings, and your choice of what it shows
- Show the words while you talk, choose the microphone, and ask before unsaved changes are lost
- Talk instead of type, and settings with a search
- Read videos and recordings with a voice pack
- Choose many chats, readable graph, notes as a list, panels you can resize, and source marks that always open
- Start screen to go on from, drafts as a grid of previews, clear answer steps, alerts top right
- One menu for chats and workspaces, an archive, and alerts that close
- Call memory notes, and speak to the person
- Open links and read what is said in YouTube videos
- Workspaces with chats, sources and knowledge, on one layout
- Our own icon set
- The app learns from a chat by itself, and a workspace can keep to itself
- Fix the UX critique findings and most of the backlog
- The model's room in pages, beside the send button
- The Drafts library, and drafts used across chats
- Drafts in the chat, replacing the canvas
- The draft panel, with versions and what changed
- A forked chat keeps its drafts
- The model sees the chat's drafts and the open one
- Write_draft and edit_draft, in place of create_file
- A versioned store for drafts, kept when their chat is deleted
- A Save as Word button that is always on screen
- Say when a document is ready, and how it reaches the model
- Read a claim and the passage behind it at the same time
- A run view, and a task list the harness owns
- One node per name, deduped when it is written
- Write tools behind a permission gate, and a code map of the project
- Desk/sheet/paper surfaces, Atkinson type and rounded sections
- Draw the window title bar inside the app on Windows
- Let the AI make PDF, Word and Markdown files with a card, viewer and download
- Move the old data folder and verdant.db to the Anukri names
- Remake persona pictures 7 and 8 without the purple background
- Finish the move to shadcn/ui, persona pictures, polish from a screen review
- Sidebar, settings and chat controls on shadcn/ui (work in progress)
- Tint the mark with a darker shade of the chosen accent
- Add Neel, Peacock and Graphite accents, with Neel as the brand color
- Redesign on shadcn/ui with light, dark and system themes
- Rename Verdant to Anukri, with a new mark and app icons
- Link a project folder; answers cite checked sources
- Save an answer as Word, Markdown or PDF
- Read, search and cite long documents; global user facts
- Move the agent loop to Rust, add the context assembler and memory blocks
- Add pipeline editor with visual node-based workflow builder
- Implement multi-version artifact rendering and session state tracking
- Implement interactive artifact canvas and sidebar render panel
- Implement agent tool execution, custom tauri sidecars, and collapsible agent tool outputs UI
- Implement database migration, layout rendering configurations, and force-directed graph auto layout utility
- Calculate context lengths dynamically and add warnings to input when nearing budget
- Implement project file inclusion modes and AI file summarization
- Fetch model context lengths and implement context limits budget tracking indicator
- Implement local file attachment uploads and database-backed object storage
- Implement custom system personas and bind them to project workspace environments
- Migrate preferences page to a global modal and streamline sidebar footer
- Datetime stamp for responses
- Implement scroll-to-bottom action button and smart auto-scrolling handler
- Support LaTeX math rendering in markdown outputs using remark-math and rehype-katex
- Implement session forking and message branching on edit
- Support multi-turn message variant branching and navigation
- Replace window.confirm with unified ConfirmModal component
- Associate sessions with projects in frontend
- Implement project workspace and project management pages
- Associate sessions with projects
- Add projects db schema and basic tauri commands
- Improve graph extraction model selector to pull local models as a dropdown options list
- Support thinking process tags and content parsing for reasoning models
- Implement collapsible sidebar and resizable collapsible knowledge graph panel
- Add Cmd+N/Ctrl+N shortcut for new chat, configure Search shortcut, and display shortcuts on hover only
- Add session rename and delete options to Sidebar and ChatPage
- Integrate database, Tauri command handlers, settings, and main application shell
- Add memory module and knowledge graph extraction & visualization
- Implement sessions management and messaging interface
- Add app settings and Ollama provider integration
- Add initial SQLite database schema, migration, and export utility
- Add layout, sidebar, common components, and ui store

### Faster

- Small cards write almost twice as fast
- The search model takes 0.8 GB less of the card
- Load pages, graph panel and settings on first use; drop chrono

### Mended

- The last step is for the answer, so a long search never ends in silence
- The setup does not start with 0 MB of 0 MB
- Source marks of a file that is sent whole open the right page or moment
- The first start follows the size of the window
- Open a database from the old workspace branch
- Each database step is whole or not at all, and a half step is repaired
- Say why the app cannot start, and start without the media parts of Windows
- Keep the running text of each chat apart
- Long names in the side bar fade out and use the whole row
- Find words inside chats
- Show and undo the notes the model writes itself
- A draft stays with its own chat
- Show what changed scrolls to the first change
- A long line of code no longer pushes the app off screen
- Number a project file sent whole, so citing it is not a lie
- Refuse an object id that can escape the object store
- Open the Save menu upward; bring the e2e scripts up to date and add the long-document check
- Block outside loads, route Ollama calls through Rust, quiet WebView2; add setup guide
- Keep tools picked before the first message, answer again after a tool call, report a blocked web search
- Retry a failed document search and have the model say it failed
- Keep the model's reasoning out of the chat preview
- Citation popover follows the theme; README typo
- Tweak knowledge graph, settings and search modal
- Fix hex color typo in selection link variable
