# Model tests

Which models we tried in Anukri, and how well they did.
No model grades an answer here: a script checks each one against a fact that is in the test documents.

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

**The small models are good enough to offer.** They have three weak sides:

- They forget the source numbers more often. On `revision`, `qwen3.5:9b` gave them in 7 of 10 answers and `qwen3.5:4b` in 9 of 10. The big one always gave them.
- On questions they took longer than the big one. Their drafts were faster.
- Read by eye, their drafts hold a line or two that does not belong there, such as a check of another machine part.

**A rule in the prompt helped.** At first, `qwen3.5:4b` named the old value first and passed `revision` 3 of 5 times.
Now the prompt says that the newer version comes first (`CITE_RULE` in `docs.rs`), and all ten answers put it first.

**Without a graphics card it is slow.** On a fast laptop processor, `qwen3.5:4b` reads 94 tokens a second and writes 9.
A question with 3,000 tokens of passages then waits about half a minute for the first word.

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
