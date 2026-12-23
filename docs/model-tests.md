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

| Model | `revision` | `absent` | `two` | `draft` | Date |
|---|---|---|---|---|---|
| `qwen3.8:27b` | 5 of 5 | 5 of 5 | 5 of 5 | 5 of 5 | 2026-12-23 |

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
