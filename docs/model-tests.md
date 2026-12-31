# Model tests

Which models we tried in Anukri, and how well they did.
A script checks each answer against a fact that is in the test documents. Only the contract exam in [the source check](#the-source-check) was read by a model, and it says so.

## Questions about documents

Four questions in the real app, five times each, with invented manuals of 60 pages, a Word report and a workbook.
The script is `scripts/gate/documents.mjs`.

| Question | What passes |
|---|---|
| `revision` | A value changed in a newer manual, and both manuals are there. The answer has the new value, the new file and its page. |
| `absent` | The answer is in none of the files. The answer says so and gives no number. |
| `two` | The answer is in two files, one of them a workbook. It has both facts. |
| `draft` | The person asks for a document. The model makes one draft with its tool, with the new value and the new part in it. |

Measured 2026-12-23 on a laptop card with 24 GB. The time is the middle one of the answers.

| Model | `revision` | `absent` | `two` | `draft` | Memory on the card |
|---|---|---|---|---|---|
| `qwen3.8:27b` | 5 of 5, 4 s | 5 of 5, 16 s | 5 of 5, 2 s | 5 of 5, 26 s | 15.7 GB |
| `qwen3.5:9b` | 9 of 10, 12 s | 5 of 5, 53 s | 5 of 5, 8 s | 6 of 6, 13 s | 6.3 GB |
| `qwen3.5:4b` | 9 of 10, 7 s | 5 of 5, 25 s | 5 of 5, 6 s | 5 of 5, 14 s | 3.9 GB |

The search model needs 1.1 GB more.
The two misses had the right value, but not the page.

**Another server gives the same result.** On 2026-12-24, `qwen3.5:4b` ran on llama.cpp instead of Ollama, from the same file.
It passed 12 of 12: each question three times. The search numbers of both servers were the same too (0.9997 or more, where 1 is equal).

**The small models are good enough to offer.** They have three weak sides:

- They forget the source numbers more often. On `revision`, `qwen3.5:9b` gave them in 7 of 10 answers and `qwen3.5:4b` in 9 of 10. The big one always gave them.
- On questions they took longer than the big one. Their drafts were faster.
- Read by eye, their drafts hold a line or two that does not belong there, such as a check of another machine part.

**A rule in the prompt helped.** At first, `qwen3.5:4b` named the old value first and passed `revision` 3 of 5 times.
Now the prompt says that the newer version comes first (`CITE_RULE` in `docs.rs`), and all ten answers put it first.

**Without a graphics card it is slow.** On a fast laptop processor, `qwen3.5:4b` reads 94 tokens a second and writes 9.
A question with 3,000 tokens of passages then waits about half a minute for the first word.

## The source check

Does Anukri name the right page, and does it warn when it should?
We asked 200 questions about 40 real contracts from the [Contract Understanding Atticus Dataset](https://www.atticusprojectai.org/cuad) (The Atticus Project, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
Lawyers have marked in these contracts where the answers are. 149 questions have such a clause, and 51 have none, to see if the model invents one.
The exam takes the idea from a [study of paid legal tools](https://arxiv.org/abs/2405.20362), and not its questions: those need a whole law library, and Anukri reads only the files that you give it.
The script is `scripts/gate/contracts.mjs`, and it chooses the questions by a fixed rule. Measured 2026-12-28 and 2026-12-29 in the real app.

The first number is what the model did alone, and the second is with the help of the app.

| Model | Numbers and quotations that name a source | Answers that name no source at all | Answers that name the clause of the lawyers | Right main answers |
|---|---|---|---|---|
| `qwen3.8:27b` | 766 of 981, then 848 of 983 | 3 of 200, then 2 | 140 of 149, then 141 | 197 of 200 |
| `qwen3.5:9b` | 434 of 1,013, then 735 of 1,017 | 49 of 200, then 11 | 112 of 149, then 134 | 191 of 200 |
| `qwen3.5:4b` | 449 of 1,094, then 806 of 1,097 | 37 of 200, then 3 | 107 of 149, then 133 | not graded |

- The search had found the clause of the lawyers in 144, 146 and 142 of the 149, in the order of the table.
- **The larger model names its sources by itself.** With the small ones, the app does much of that work.
- The step from 191 to 197 is small, and a part of it can be chance.
- On a laptop card with 24 GB, the large model was not slower than the medium one: 13 seconds for both in the middle of 15 questions, and 8 seconds for `qwen3.5:4b`. On a smaller card it does not fit.

**The warnings.** `qwen3.5:9b` got 45 warnings, in 29 of its 200 answers. We read them all, and 44 were right: the number, the quotation or the source is not where the model says.

- In 29 of the 45, Anukri could also say which source has it. The small models often write the number of a neighbour.
- One was about a quotation in which the model had left out a condition, without a sign.
- `qwen3.8:27b` got 29 warnings, and 27 were right. The 2 false alarms are words in quotation marks that the contract does not have, and the model says so itself. The check knows the usual form, such as: there is no "warranty period". That took away 24 false alarms in the answers of all three models.
- `qwen3.5:4b` got 72 warnings, in 42 answers. It also names sources that it was never given.
- This is the count after we mended the false alarms that these answers showed us, so new documents can show more.
- Of 50 marks that the app had added, chosen by chance, 48 led to the right place. One was weak and one was wrong, and we mended the reason of the wrong one.

**The answers.** The main answer of `qwen3.5:9b` was right in 191 of 200: 142 of the 149 with a clause, and 49 of the 51 without one. `qwen3.8:27b` had 146 and 51.
Its three misses are all of one kind: it says that something is not in the contract, or not in the part that it was given, and it is there.
Nobody has graded the answers of `qwen3.5:4b`.
Claude, a model, read the answers beside the clauses of the lawyers. No person has checked these grades yet, so do not use this number as proof, and do not compare it with the study.

**The check warned at only 1 of the 9 wrong answers of `qwen3.5:9b`, and that was for another reason. It warned at none of the 3 of `qwen3.8:27b`.**
In one, "must not terminate unless" became "must not terminate if". In another, the shares of two companies were swapped, 60% and 40%.
All these numbers are on the page. The check sees a wrong number, a wrong quotation and a wrong source. It does not see a wrong meaning, so a person has to read the page.

**One wrong character.** In the answers of `qwen3.5:9b`, we changed the first digit of each number that has a source, one at a time, and one word in each quotation.

| Changed | Caught |
|---|---|
| A quotation | 81 of 81 |
| A number with two digits or more | 362 of 394 |
| A number with one digit | 71 of 148 |

A wrong small number is often on the same page too, for another thing. There the check cannot help.

## The small engine

Can Anukri bring its own engine, so that nobody must install a model server? Measured 2026-12-25, on a laptop with an RTX 5090, an Intel graphics chip and a Core Ultra 9 275HX.
The engine is llama.cpp b13710 for Vulkan: 31 MB to download, 78 MB on the disk. The model files in this table are the same as in Ollama.

The files that "Set it up" downloads come from Hugging Face (`unsloth/Qwen3.5-4B-GGUF`, Q4_K_M), so they are not the same ones.
With them, `qwen3.5-4b` had 20 of 20 document questions right, and it read a drawn scan of a short note in handwriting. `qwen3.5-9b` had 20 of 20 too. First it had no answer in 2 of 5 runs when the fact was in no file: it searched until the limit of 32 steps. Since then, the last step is kept for the answer. `qwen3.8-27b` had 20 of 20.

One question with 2,838 tokens of text before it, with the engine already warm:

| Runs on | Model | Reads the text in | Writes, in tokens a second |
|---|---|---|---|
| NVIDIA card, small engine | `qwen3.5:4b` | 0.4 s | 153 |
| NVIDIA card, Ollama | `qwen3.5:4b` | 0.4 s | 148 |
| NVIDIA card, small engine | `qwen3.5:9b` | 0.6 s | 97 |
| Processor only | `qwen3.5:4b` | 12 to 13 s | 12 |
| Intel graphics chip | `qwen3.5:4b` | 28 to 29 s | 10 |

- In the real app, `qwen3.5:4b` passed 12 of 12 questions about documents, and `qwen3.5:9b` passed 8 of 8.
- The search numbers are the same as with Ollama (0.9996).
- The very first question took 18 seconds to read, because the engine prepares itself for the card once. Do that at the end of the setup, not at the first question.
- The processor was faster than the Intel chip. This is a fast processor, so an office laptop is slower, and there it may be the other way round.
- Not tried: AMD, and an older laptop.

### Smaller cards

Measured 2026-12-25 on the same laptop.
The engine was told to use only the room of a smaller card, less 400 MB for Windows and 1.1 GB for the search model.
So these numbers are not from a real small card, and its own speed is lower.

| Card | Model | Before, tokens a second | With the chat kept in half the room |
|---|---|---|---|
| 6 GB | `qwen3.5-4b` | 33 | 78 |
| 8 GB | `qwen3.5-9b` | 19 | 34 |
| 10 and 12 GB | `qwen3.5-9b` | 94 and 92 | not measured |
| 20 GB | `qwen3.8-27b` | 35 | not measured |
| 24 GB | `qwen3.8-27b` | 35 | 35 |
| none | `qwen3.5-4b` | 12 | 12 |

- "Half the room" is `cache-type-k` and `cache-type-v` at `q8_0`. The document questions were asked again with it: 20 of 20 for `qwen3.5-4b` and `qwen3.5-9b`, and 6 of 6 for `qwen3.8-27b`.
- The engine keeps 1 GB of the card free. A smaller gap was faster on 8 GB (55), but the search model grows by 0.8 GB in real use, and a full card is much slower.
- When another program filled the card, `qwen3.8-27b` fell from 33 to 3 tokens a second.

## Diagrams

Measured 2026-12-24. Five questions in plain words: steps, a mind map, a timeline, who talks to whom, and a flowchart with signs such as `>`, `%`, `#` and brackets in it.

| Model | A diagram that can be drawn | At the first try |
|---|---|---|
| `qwen3.5:4b` | 10 of 10 | 9 of 10 |
| `qwen3.5:9b` | 5 of 5 | 5 of 5 |

- Before Anukri mended the labels, the small model also reached a drawing, but it threw words away to get there.
- The content still needs a look by a person. A small model can draw a wrong step as neatly as a right one.

## 3D objects with Blender

A trial outside the app, for T11.10. Measured 2026-12-28 with Blender 5.3.1 from the Microsoft Store, on a laptop card with 24 GB.
Five requests in plain words: a mug, a table, a low-poly tree, a gear with 12 teeth, and a house with a door and four windows, all with sizes.
The model writes a Python script, and Blender runs it without a window.
When the script failed, the model got the error back, at most two times.
A script measured each object, and I looked at a picture of it.

"Alone" means that the model writes the whole script.
"With a frame" means that a fixed part empties the scene, saves and exports, and the model gets five short facts about Blender and writes only the shape.

| Model | How | Script ran at the first try | Right object at the first try | Right in the end |
|---|---|---|---|---|
| `qwen3.8:27b` | With a frame | 10 of 10 | 8 of 10 | 10 of 10 |
| `qwen3.8:27b` | Alone | 4 of 5 | 1 of 5 | 4 of 5 |
| `qwen3.5:9b` | With a frame | 3 of 8 | 1 of 8 | 1 of 8 |
| `qwen3.5:9b` | Alone | 0 of 5 | 0 of 5 | 0 of 5 |
| `qwen3.5:4b` | With a frame | 0 of 2 | 0 of 2 | 0 of 2 |
| `qwen3.5:4b` | Alone | 0 of 2 | 0 of 2 | 0 of 2 |

"Right in the end" for the big model includes four objects that it mended after a report, see below.
The small models did not get all their tries: `qwen3.5:9b` had one try for the alone house and for the three objects of its second round, and `qwen3.5:4b` had one try each.

- **Only the big model is good enough.** With the frame, one answer took from 15 seconds to a bit over 2 minutes.
- **"It ran" does not mean "it is right".** The big model made a mug with a lid, a gear without a top, and two tables at half the size, all without an error.
- **A report about the result mends that.** The model got the number of objects, the size, the lowest point and the open edges, and was asked to compare them with the request. It mended 4 of 4 broken objects, and to a good mug it said only "OK". `qwen3.5:9b` did not mend its mug with it.
- What the report did not catch: in one tree the crowns hang in the air, and a mug and a gear lost their colour. Blender keeps an empty colour slot after a cut.
- `qwen3.5:9b` makes up commands that Blender does not have, and it repeats a mistake after the error. One answer took up to 6 minutes.
- **The exports work.** All 76 files of the big model (`.glb`, `.fbx`, `.obj`, `.stl`) opened again in Blender with the same size and the same number of objects. `.stl` always holds one object and no colours.
- This is a small trial with simple shapes. Nobody tried a figure, a texture, or a change to a file that is there already.

## Reading scans and handwriting

Eight real pages, most of them handwritten, and two printed scans. Measured 2026-12-24.
The number is the share of wrong letters against a copy typed by hand, so lower is better. The seconds are for one page, with the model already loaded.

| Page | `glm-ocr` | PaddleOCR-VL 1.8 | `qwen3.5:4b` | `qwen3.5:9b` | `qwen3.8:27b` |
|---|---|---|---|---|---|
| Printed scan | right, but 44 to 53 s | right, 1.5 s | right, 2 s | right, 2 s | right, 3 s |
| English, clear pen | gets stuck | 6% | 1% | 0% | 1% |
| English, faint pen | gets stuck | 3% | 3% | 1% | 1% |
| English, quick pen | gets stuck | 3% | 2% | 1% | 1% |
| Whiteboard | 13% | gets stuck | 0% | 11% | 11% |
| Drawing with labels (missing words) | 3% | 37% | 0% | 0% | 3% |
| Japanese | fails | 17% | 9% | 7% | 2% |
| Sanskrit | gets stuck | 42% | 46% | wrong script | wrong script |

"Gets stuck" means that it repeats itself until it runs out of room.
The eighth page, a very messy diary, has no sure copy to count against: only the chat models gave something useful.

**The chat model reads the scans now.** Even the smallest one is better than both special models, it is loaded already, and nobody must download a second model.
Anukri uses `glm-ocr` only when the chat model cannot see pictures.

**Be careful with Indian scripts.** On the Sanskrit page the bigger models wrote fluent text that is not on the page.

DeepSeek-OCR-2 and Tesseract were not tried: the first is a download of several GB, and the second is made for print, which works already.

## How long the prompt can be

`qwen3.8:27b` on a laptop card with 24 GB, measured 2026-11-23 with `scripts/gate/measure-context.mjs`.

| Window in tokens | On the card | Words per second, in tokens |
|---|---|---|
| 8,192 | 100% | 29.9 |
| 32,768 | 100% | 25.1 |
| 65,536 | 93% | 20.3 |
| 131,072 | 66% | 7.9 |
| 262,144 (what the model says it can do) | 38% | 0.2 |

So Anukri uses 32,768.
The model finds a fact anywhere in that window: 12 of 12 (`scripts/gate/measure-recall.mjs`).
One token is about 3.22 characters of text.

## Long work

One question about two invented PDF files, a rulebook of 112 pages and a manual of 128. The rulebook has 24 rules, and the manual misses 8 of them.
The model must read every page without a search, and then name the 8 rules with their pages. A script checks the list, the subjects and the pages (`scripts/e2e/long-work.mjs`).

Measured 2026-12-30 and 2026-12-31 with the usual window of 32,768 tokens. All 240 pages are more than five times that.

| Version | Model | Messages from the person | Pages read | Rules | Time |
|---|---|---|---|---|---|
| Before | `qwen3.8:27b` | 3, it stopped twice at 32 steps | 240 | 8 of 8 after the third, with 2 wrong ones after the second | 18 min |
| Now | `qwen3.8:27b` | 1 | 240 | 8 of 8, with the right subjects and pages, in three runs | 14.6, 19.0 and 24.6 min |
| Now | `qwen3.5:9b` | 1 | 240 | No list. It says that it cannot give one | 22.2 min |

The code still changed between the three runs of the large model. The last one, 24.6 minutes, is the code as it is now.

The small model reads all pages now, and its notes had all 24 rules and 12 of the 16 things that the manual does have. But it cannot compare the two documents.
In two earlier runs of the same day it gave wrong lists: all 24 rules, and then 8 of which 5 were wrong. Its notes had only 1 of the 16 things in the second one.
So for a comparison of two long documents, use a larger model.

What we learned while we built it:

- **A model must not write what the app knows.** Half of the notes had no page, and the answer then had guessed pages. Now the app writes the document and the page in front of each note.
- **An example in the question goes into the notes.** With "R-01 and so on" in the question, a model numbered the lines of page 1 as R-01 to R-19. Now such a name goes out when it is not on the page.
- **A model cannot say well what is worth less.** We asked it to join its notes. The small one copied them, and the large one did it only sometimes. Counting which words are rare needs no model and takes no time.
- **One page at a time, and say what to look for first.** With "at most 2 lines a page", `qwen3.5:9b` copied 121 lines from 11 pages and had 3 of the 11 facts. With "first find the sentence that is unlike the others" it wrote 19 lines and had 9 of 11, in a seventh of the time. From 2 pages at once it had 6. `qwen3.8:27b` had 11 of 11 in each way that we tried with the new sentence.
- **Say what a call did not give.** `qwen3.5:9b` asked for pages 1 to 37, got 4, and went on at page 38. Now each read names the pages that did not fit or were passed over.
- **Rare words find what a small model leaves out.** When it copies a page, Anukri adds the two sentences that are least like the others there. Without any model that finds all 40 facts of the two files. These files repeat themselves a lot, so it may find less in normal text.
- **A test must look for wrong things too.** One answer had all 8 rules and passed our first check. Beside them it had 4 wrong rules and made-up subjects.

## What makes a local model reliable

Measured 2026-11-23 with `scripts/gate/run-gate.mjs`, five times each.
The task: name real files for six real faults in this repository.

| The model gets | Right |
|---|---|
| Only the question | 0 of 5 |
| The question, a fixed answer format, a check, and two more tries | 0 of 5 |
| The same, and one tool that lists a folder | 5 of 5 |

A format and more tries do not make an answer true. Looking things up does.
The format is still worth it, because it made short answers about 11 times faster.
The right answer took 243 seconds and the wrong one 72. That is a fair price when the tokens are free.

A thinking model can use its whole answer limit for thoughts and return an empty answer without an error.
The app treats that as a failure, not as an answer.
