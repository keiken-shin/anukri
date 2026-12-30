# Setting up Anukri for a team

One GPU server runs the model.
Each person installs Anukri on their own PC and points it at that server.
Chats and documents stay on each PC; only the questions, and the document passages that go with them, travel to the server.

## 1. The GPU server

1. Install [Ollama](https://ollama.com/download).
2. Download the two models:

   ```bash
   ollama pull qwen3.8:27b
   ollama pull qwen3-embedding:0.6b
   ```

   The first is the chat model; it also reads images.
   The second finds the passages in documents that match a question.
   Any other chat model works too; one that is too small gives weaker answers.
   The chat model reads scanned PDFs too, if it can see pictures.
   If yours cannot, run `ollama pull glm-ocr` and Anukri uses that for scans.

3. Let the other PCs reach it.
   Set these environment variables for Ollama, then restart it:

   | Variable | Value | Why |
   |---|---|---|
   | `OLLAMA_HOST` | `0.0.0.0:11434` | Ollama listens only on the server itself until this is set. |
   | `OLLAMA_KEEP_ALIVE` | `30m` | The default is 5 minutes. After that the model unloads, and the next question waits for it to load again. |
   | `OLLAMA_NUM_PARALLEL` | leave unset at first | How many questions run at the same time. Others wait in a queue. Raise it only if people wait often and the GPU has free memory. |

   On Windows: quit Ollama from the tray, set the variables under *Edit the system environment variables*, and start Ollama again.
   On Linux with systemd: `sudo systemctl edit ollama`, add `Environment="OLLAMA_HOST=0.0.0.0:11434"` under `[Service]`, then `sudo systemctl restart ollama`.

4. Open port `11434` in the server's firewall, **for the office network only**.
   Never expose it to the internet: Ollama has no password.

5. Check it from another PC: open `http://<server-name>:11434` in a browser.
   It should say *Ollama is running*.

The traffic between the PCs and the server is plain HTTP, not encrypted.
Inside one office network that is usually acceptable; across sites, put it behind a VPN.

## 2. Each PC

1. Run the installer: `Anukri_<version>_x64-setup.exe`.
   It installs for the current user and needs no administrator rights.
   If Windows shows a blue warning, click **More info** and then **Run anyway**: the installer has no Windows certificate yet.
2. Start Anukri and go through the first start.
   On the page about models, click **I have my own model server**.
3. Type `<server-name>` and click **Connect**.
   Without a port, Anukri tries the usual ones.
   If the server asks for a key, the page asks for it too.
4. Click `qwen3.8:27b`, then **Next**.

You can change all of this later in **Settings**, then **Models**.

That is all. Start a workspace, add documents, and ask.

## Other model servers

Anukri also works with LM Studio, llama.cpp (`llama-server`), and other servers that speak the OpenAI format, such as vLLM and Jan.
Give it the address in the first start, or in **Settings**, then **Models**. It finds out by itself which kind it is.
On another computer, llama.cpp also needs `--host 0.0.0.0`, or it listens only to that computer itself.

- **Room.** These servers decide how much a model can read at once, and Anukri uses what they give.
  Give the model 32K tokens if the card can hold it, and never less than 16K.
  In LM Studio this is *Context Length*. For llama.cpp it is `-c 32768 -np 1`.
- **Search in documents.** This needs one more small model, Qwen3 Embedding 0.6B.
  Under the models, in the first start and in **Settings**, then **Models**, Anukri tries the search and says if it works, and where it runs.
  LM Studio can have it next to the chat model.
  A llama.cpp with a models file (`--models-preset`) can have it next to the chat model, too.
  Write `embeddings = true` under it in that file, or it refuses to search.
  Let it keep two models at once (`--models-max 2`), or each search throws the chat model out.
  A llama.cpp without a models file runs one model, so start a second one for the search, on the same computer, at port 8081.
  Anukri finds it by itself:

  ```bash
  llama-server -m Qwen3-Embedding-0.6B-Q8_0.gguf --embeddings --port 8081 -c 8192 -b 8192 -ub 8192 -np 1
  ```

  Or keep Ollama on the PC with `qwen3-embedding:0.6b`. Anukri uses it for the search only.
  Documents that were read already stay searchable, because it is the same model.
- **Pictures and scans.** For llama.cpp, add the picture part of the model with `--mmproj`.
- **Getting models.** Of these programs, only Ollama can get a model from inside Anukri. In the others you add models yourself.
- **Keys.** If the server asks for a key, set it in the same place. Windows keeps it in its Credential Manager, and Anukri sends it to that address only.
  Over plain `http`, others on the network could read it. Use `https` for a server outside your own network.

## What leaves the PC

- Questions, and the document passages that match them, go to the model server set in Settings. With Anukri's own engine, that is this PC.
  If that server cannot search documents, the passages and the words you search for go to Ollama on this PC, when it runs there.
- A new model, only when someone clicks "Set it up" or "Get it". For Anukri's own engine, the app downloads the model from `huggingface.co` and the engine from `github.com`. With Ollama, the Ollama server in Settings downloads it from `ollama.com`.
- The voice pack, only when someone clicks "Get the voice pack": the app downloads files from `huggingface.co` and `github.com`.
  Nothing is sent, and after that recordings, and what you say into the microphone, are read on this PC only.
- If someone turns on **web search** in a chat, the search words go to DuckDuckGo, and a link that is read is fetched from its own site (a YouTube link from YouTube). It is off by default.
- Once a day, the app asks `github.com` if there is a newer version of Anukri. It gets it only when someone clicks. It can be turned off in Settings, under About Anukri.
- Anukri itself sends nothing else, and it has no telemetry.
  Its screen cannot load fonts, pictures or scripts from the internet: a security policy blocks it.
  A picture link in an answer shows as a link, and opens in your browser only if you click it.
- One thing is outside Anukri's control.
  The screen runs on Microsoft WebView2, the Edge engine built into Windows.
  Anukri turns off its update checks, feature downloads and error reports.
  But at start, WebView2 still opens one connection to `substrate.office.com`, Microsoft's Office profile service.
  If the person is signed in to Windows with a Microsoft account, WebView2 uses that sign-in to download the account's own profile and profile picture.
  This was found in the WebView2 process memory: the replies are `profileb2` (profile) and `ImageB2` (picture), for the Microsoft Edge app ID.
  It sends no Anukri data: no questions, no documents, no answers.
  No app setting stops it. These were tested and did not help: about 25 Edge sign-in and account switches, and WebView2 private mode.
  If this matters for your site, IT can block outgoing internet for `msedgewebview2.exe` with a firewall rule (Anukri does not need it; Ollama and web search go through Anukri itself, not WebView2).
  This rule was not tested here, because it needs administrator rights, and it also affects other apps that use WebView2.

## Where the data is

Each PC keeps everything in `%APPDATA%\com.anukri.app`, in one file, `anukri.db`, plus the added documents in `objects`.
To back up a PC, close Anukri and copy that folder.
