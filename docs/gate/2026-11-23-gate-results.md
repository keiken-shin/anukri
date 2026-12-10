# Phase 0 Reality Gate: Results

Date: 2026-11-23
Model under test: `qwen3.8:27b` (27.3B, Q4_K_M, 16.5 GB on disk)
Host: Ollama 0.34.0 at `http://127.0.0.1:11434`
Hardware: RTX 5090 laptop, 24 GB VRAM, Intel Ultra 9 275HX, 32 GB RAM, Windows 11 Home
Scripts: `scripts/gate/measure-context.mjs`, `scripts/gate/measure-recall.mjs`, `scripts/gate/run-gate.mjs`

Status: COMPLETE. All of T0.2, T0.3 and T0.4 are measured.
The gate passes, but not for the reason the plan assumed. See the gate decision
at the end.

## T0.2, axis 1: does the KV cache fit in VRAM?

Ollama allocates the KV cache at load time from `num_ctx`, so a one-token
generation is enough to measure the footprint.
`/api/ps` reports `size` (total resident) and `size_vram` (the part on the GPU).
When `size` exceeds `size_vram`, layers have been offloaded to the CPU.

| num_ctx | Verdict | Total | On GPU | On GPU % | Generation speed |
|---|---|---|---|---|---|
| 8192 | FITS | 16.11 GB | 16.11 GB | 100% | 29.9 tok/s |
| 16384 | FITS | 16.13 GB | 16.13 GB | 100% | 26.4 tok/s |
| 32768 | FITS | 16.20 GB | 16.20 GB | 100% | 25.1 tok/s |
| 65536 | SPILLED | 17.11 GB | 15.83 GB | 93% | 20.3 tok/s |
| 131072 | SPILLED | 19.48 GB | 12.95 GB | 66% | 7.9 tok/s |
| 262144 | SPILLED | 26.23 GB | 10.02 GB | 38% | 0.2 tok/s |

### Findings

**The usable window is 32768 tokens.**
That is the largest size that stays entirely on the GPU.

**The model advertises 262144.**
`qwen35.context_length = 262144` comes straight from `/api/show`.
The real figure is 8 times smaller.
Any code that trusts the advertised number will thrash.

**Spilling costs speed, not just memory, and it falls off a cliff.**
At 65536 the model is 93% on the GPU and loses about 19% of its speed.
At 131072 it is 66% on the GPU and loses 68% of its speed, down to 7.9 tok/s.
At the advertised 262144 it needs 26.23 GB, which does not fit a 24 GB card at
all, so only 38% stays on the GPU and generation collapses to 0.2 tok/s.
That is 150 times slower than the same model at 8192.
The advertised window is not merely tight. It is unusable.

**The two-model design holds.**
At `num_ctx` 32768 the worker model occupies 16.20 GB, leaving about 7.8 GB.
`ornith:9b` needs 5.2 GB.
So a 32k worker and a small helper can both stay resident on one card.

### What this changes in the plan

Principle P1, "the context window is the scarce resource", is now measured
rather than assumed.
The context assembler in Phase 2 must be built against a 32768 budget, and the
budget must be a configured value that the app can lower, not a constant read
from the model's own metadata.

## T0.2, axis 2: can the model recall from a full window?

`scripts/gate/measure-recall.mjs` plants one fact in filler text at three
depths, fills to 75% of `num_ctx`, and asks for it back.
A hit is an exact substring match. No model grades it.

The first run reported a 0% hit rate at every size, every depth, and in both
the plain and the schema-constrained condition.
That result is **void**. It was a bug in the measuring script, not a finding
about the model.

### The bug, and the proof

The script asked for the answer with `num_predict` set to 32.
`qwen3.8:27b` is a thinking model: it reasons before it answers, and the
reasoning is returned in `message.thinking`, not in `message.content`.
All 32 tokens went to reasoning, the call stopped with
`done_reason: "length"`, and `message.content` came back empty every time.

Proved with three calls on the same trivial prompt, where the answer is in the
question itself:

| Call | `num_predict` | `think` | `content` | `eval_count` | `done_reason` |
|---|---|---|---|---|---|
| A | 32 | default, on | `""` | 32 | `length` |
| B | 32 | `false` | `"7Q4-XK92"` | 8 | `stop` |
| C | unset | default, on | `"7Q4-XK92"` | 82 | `stop` |

Call A is what the script did. Call B is the fix.

### What this changes in the plan

This is not a footnote, it is a design constraint.

**On a thinking model the answer and the reasoning are two different fields,
and they share one token budget.**
Code that caps output length on such a model can return an empty answer with
no error at all.
The agent loop in Phase 1 must either turn thinking off for mechanical steps or
budget for reasoning on top of the answer, and it must treat
`done_reason: "length"` as a failure rather than as an answer.

The script now sets `think: false` for retrieval, raises `num_predict` to 128,
and records `done_reason` on every row, so a truncation can never again be
mistaken for a miss.

### Results after the fix

| num_ctx | Mode | Depth 0.1 | Depth 0.5 | Depth 0.9 | Generation time |
|---|---|---|---|---|---|
| 8192 | plain | HIT | HIT | HIT | 12.8 to 27.0 s |
| 8192 | schema | HIT | HIT | HIT | 2.8 to 3.1 s |
| 32768 | plain | HIT | HIT | HIT | 57.4 to 71.7 s |
| 32768 | schema | HIT | HIT | HIT | 4.9 to 5.1 s |

Hit rate 12 out of 12. Schema parse failures: 0.
Prompt sizes were 6382 and 25336 tokens, that is 75% of each window.

### Findings

**Recall across a full 32768 window is reliable.**
Every depth, both modes, no misses. The window that fits in VRAM is a window
the model can actually use. Axis 1 and axis 2 agree, so 32768 is the real
working number.

**Characters per token is 3.22**, identical at both sizes.
This is the calibration constant for decision D2. The old `~4 chars per token`
heuristic in `src/services/sessionContext.ts` under-counts tokens by about 24%,
so a budget built on it overflows.

**Constrained output does not help correctness, but it cuts latency by about
11 times.**
At 32768 the plain call took 57 seconds and the schema call took 5, for the
same correct answer. The schema stops the model from writing a paragraph when
one field was asked for.
So the schema plumbing earns its place after all. On speed, not on truth.

## T0.3 and T0.4: baseline against harness

`scripts/gate/run-gate.mjs` runs three tasks under the same mechanical scorer.

Condition A, baseline: one shot, free text out, lenient JSON scrape.
This mirrors `src/services/graphExtraction.ts`, so it is the application's real
behaviour today and not a strawman.

Condition B, harness: schema-constrained output through Ollama's `format` field,
plus a mechanical check, plus up to two retries with the check's error fed back.

Condition C, tools: everything in B, plus one read-only `list_dir` tool the
model may call to look at the repository before it answers.
C was added after A and B were measured. The reason is in the findings below.

The scorer is the same in every condition and it is mechanical in every one.

| Task | What it tests | The check |
|---|---|---|
| `inventory` | exact multi-item extraction, 57 names from `src-tauri/src/lib.rs` | set equality against names grepped from the file |
| `patch` | unified diff format, fixing the real `fork_session` column bug | `git apply --check` plus both column names present |
| `tasklist` | grounded file paths across six real defects | `existsSync` on every path returned |

The tasks were chosen to be hard enough to fail sometimes.
A task that passes five times out of five under the baseline cannot show whether
the harness helps.
Two of them turned out to be exactly that. See the findings.

### Results, five runs per condition

| Task | A baseline | B harness | C tools |
|---|---|---|---|
| `inventory` | 5/5 | 5/5 | not applicable |
| `patch` | 5/5 | 5/5 | not applicable |
| `tasklist` | 0/5 | 0/5 | **5/5** |
| **Overall** | **0.67** | **0.67** | **1.00** on the only task it applies to |

Condition C passed five times out of five, every run on the first attempt, with
no retry, using 14 `list_dir` calls and 240 to 246 seconds per run.
The run-to-run spread is 6 seconds and the tool-call count is identical in all
five. The behaviour is stable, not lucky.

Condition C applies only to `tasklist`.
The other two tasks are answered from text that is already inside the prompt,
so there is nothing for a tool to look up.

### Findings

**Schema and retry on their own gave exactly zero lift.**
0.67 against 0.67. Not a small gain, not a regression. Nothing.
This is the most useful number in the whole gate, and it is a negative one.

**Two of the three tasks could not measure anything.**
`inventory` and `patch` both passed five times out of five under the plain
baseline. A task at 100% has no room to improve.
`patch` is the more surprising of the two: the model produced a unified diff
that `git apply --check` accepted on all ten attempts, with correct hunk
headers. Diff formatting was expected to be a weak point. It is not.

**The one hard task failed for a reason the harness could not reach.**
Under both A and B the model invented file paths that look right and do not
exist, for example `src-tauri/src/commands/chat.rs` and `src/services/chat.ts`.
Condition B retried twice and fed the checker's error back each time.
It still failed, because nothing in the loop let the model find out which paths
are real. It could only guess again.
B spent three attempts and between 220 and 568 seconds per run to reach the
same wrong answer the baseline produced in 72 seconds.

**One read-only tool fixed it, five times out of five.**
Condition C passed every run on the first attempt, with no retry.
The model stopped guessing and started looking.
A single `list_dir` tool moved a task from 0% to 100%.

### What this changes in the plan

The thesis said a harness makes a mediocre local model reliable.
These numbers say something sharper, and it is worth stating precisely:

**Constrained output shapes an answer. It cannot ground one. Only tools can.**

Schema-constrained decoding and retry loops are plumbing. They stop the parser
from choking, and the recall test shows they also cut generation time by about
11 times, so they stay and they are cheap. But they are not where correctness
comes from, and building them first would have produced a faster app with the
same pass rate.

Grounding is where the lift lives, so tools come first.
This reorders the plan: the tool surface and the agent loop in Phase 1 are the
whole bet. The context assembler in Phase 2 matters because it decides what a
tool's output costs, not on its own.

It also sets the honest price of reliability.
The grounded runs took about 243 seconds against the baseline's 72, and made 14
extra model calls, to turn a confident wrong answer into a correct one. That
trade is the product. It is only acceptable because the tokens are free and
local, which is exactly principle P4.

## Gate decision

**The gate passes. The plan proceeds, with one change of order.**

The exit condition was: if the pass rate does not move, stop and rethink.
It moved, from 0 out of 5 to 5 out of 5, on the only task that had room to
move.

But the gate also falsified part of its own design, and that is the result
worth keeping:

1. The harness as the plan defined it, schema plus checker plus retry, gave
   **zero** correctness lift. 0.67 against 0.67.
2. The lift came entirely from one read-only tool. 0% to 100%.
3. So the thesis is confirmed in a narrower, more useful form:
   **a local model becomes reliable when it can look things up, not when its
   output is constrained.**

### What is now settled, and what it costs

| Question | Answer | Evidence |
|---|---|---|
| Usable context window | 32768, not the advertised 262144 | axis 1, VRAM fit |
| Is that window really usable | Yes, 12 of 12 recalls | axis 2, after the fix |
| Characters per token | 3.22 | axis 2, both sizes |
| Does schema plus retry improve correctness | No. Zero lift | T0.3 against T0.4 |
| Does schema improve speed | Yes, about 11 times faster | axis 2, plain against schema |
| Does one tool improve correctness | Yes. 0% to 100% | condition C, 5 of 5 |
| Price of that correctness | 3.4 times the wall time, 14 extra calls | condition C against baseline |

### Changes this forces in the plan

- **Phase 1 is the whole bet.** Tools and the agent loop come first. The
  context assembler and the memory blocks follow them, not the reverse.
- **The schema layer stays, re-justified.** Keep it for latency and for parser
  safety. Do not expect accuracy from it. Do not build it first.
- **Thinking models need explicit handling.** `done_reason: "length"` must be a
  failure in the loop, never an answer, and output budgets must account for
  reasoning tokens that never reach `content`.
- **Replace the two saturated gate tasks.** `inventory` and `patch` both sit at
  100% under the plain baseline, so they measure nothing. They stay recorded
  here as evidence that no harness work is needed for extraction or for diff
  formatting, which is itself a saving.
- **The 4-chars-per-token heuristic in `src/services/sessionContext.ts` is
  wrong** by about 24% in the dangerous direction. Replace it with 3.22, taken
  from measurement, before the assembler is built on it.
