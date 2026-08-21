# Verdant Intelligence Core — Design Spec

Date: 2026-08-21 · Status: DRAFT for consensus · Author: Claude (research-driven) · Owner: Anubhav

## 0. One-paragraph thesis

Verdant becomes **the agent cockpit that keeps receipts and learns which of your agents to trust, on your code.** It drives the subscription agents you already pay for (Claude Code, Codex) plus a local model on the RTX 5090 through thin official-surface adapters, runs every task in an isolated git worktree, grades the result with execution-grounded signals (tests, typecheck, lint, your verdict), records everything in a ledger, and uses that ledger to (a) show you *your own leaderboard* per repo and task class, (b) recommend and explain which arm to dispatch next under live quota pressure, (c) run *duels* (two arms, same task) when it is uncertain, and (d) compare *chains* (plan with X → implement with Y → verify with tests → review with Z) against single agents at equal token budget. The UI is deliberately commodity; the policy loop is the product.

## 1. What the research established (and what it changed)

Five independent research tracks ran from a neutral problem statement (no reference to the ChatGPT thread). Full reports: `docs/research/`.

**Confirmed (primary sources, 2026-08-21):**
- The "desktop cockpit over subscription CLIs in worktrees" category is saturated and funded (Orca 50k★, Multica 47k★, AionUi 32k★, herdr 31k★, T3 Code 20k★, Paseo, Superset, AO, Omnigent, Emdash, Codex app, Antigravity 2.0). Building another one is redundant on day one.
- **Verified absence:** no project fits a routing policy across heterogeneous harnesses to the *user's own* outcome history; none schedules across vendors on quota pressure; none treats the local GPU model as a measured agent candidate in the same ledger; none spans coding and creative tools with one ledger. The gap is a policy layer of a few thousand lines — and it is fragile (Orca/Claudexor/Bernstein could add it in a sprint).
- **The routing arm must be (harness, model, config, workflow), not the model.** Same model swings 20+ points across harnesses (Terminal-Bench 2.0 live board; three independent 2026 papers). Bare-model routing (RouteLLM, FrugalGPT, OpenRouter auto) is commodity; harness-level routing on personal outcomes is unpublished.
- **Cold-start bandits lose to "always use your favourite" for thousands of rounds** (OrcaRouter's own table). Viable learner at 5–50 tasks/week: rules/public scores as Beta pseudo-counts → Thompson sampling per (arm, coarse bucket) with hierarchical shrinkage + 8-week forgetting → shadow mode for ~50 outcomes → duels as the primary labelled-data primitive.
- **Reward must be execution-grounded.** LLM verifiers rubber-stamped 49% of grader-failing work (TeamBench). Tests/typecheck/lint/"kept after 7 days" are the reward; LLM review is the explainer.
- **Chains help conditionally:** strong planner + cheap/local executor + test verifier pays off (up to +44% or 1.4–12× cheaper, AgentCARD); chains hurt when the single agent is already strong; role direction matters by up to 36%. Chains must be charged their full token bill vs a single-arm baseline.
- **Auth boundaries:**
  - *Claude:* Anthropic support article (updated 2026-06-16): "Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription's usage limits" (planned metering **paused**). Legal page still forbids third parties from offering claude.ai login or routing requests through Pro/Max credentials *on behalf of their users*. → Spawn the official binary / Agent SDK on the user's machine with the user's login. Never lift the OAuth token. Never `--bare` (refuses OAuth by design). Billing may be re-metered with notice.
  - *Codex:* pricing page: "SDK, App Server, and CLI usage without an API key draws from your ChatGPT plan limits." `codex app-server` is the official typed JSON-RPC (thread/turn/approvals/`model/list`/`account/rateLimits/read`/`account/usage/read`). Token reuse outside Codex is outside the documented envelope.
  - *Google:* Gemini CLI lost "Login with Google" for consumer/Pro/Ultra on **2026-06-18** (API-key only now). Antigravity CLI `agy` is the subscription agent; its ToS prohibits third-party software on Antigravity OAuth, automated bans ran Feb 2026, and wrapping the official `agy` binary has no written blessing. No ACP, no approval callbacks, no quota API.
  - *Copilot:* SDK (GA, 6 languages) over `copilot --server --stdio` with permission callbacks, native `--acp`. Credits-billed since 2026-06-01; no per-user usage API. Not installed here.
  - *ACP v1 stable* (lib 1.7.0, 2026-08-20): sessions, permissions, `usage_update`, model selection via config options. Does not cover fork/steer/remaining quota. First-party servers: Gemini CLI, Copilot, OpenCode, Goose, Cursor; adapters for Codex, Letta, Claude.
- **Local inference:** Ollama (Blackwell confirmed) or llama-server CUDA-13 build; vLLM is WSL2/Docker only. Windows Sandbox is unavailable on Windows 11 Home (this machine); Codex's own Windows sandbox and git worktrees are the practical isolation.
- **This machine:** Claude Code 2.1.223 installed but **CLI not OAuth-logged-in** (`claude auth status` → `loggedIn:false`); Codex 0.146.1 logged in (model `gpt-5.6-sol`); Antigravity desktop installed, no `agy` on PATH; no Copilot/Gemini/OpenCode/Ollama; Node 26, Cargo 1.96, Docker Desktop, WSL2, `gh`; 32 GB RAM, RTX 5090 24 GB.
- **Verdant today:** ~9.4k TS + ~1.8k Rust; Ollama-only chat with knowledge graph, projects, personas, canvas, a node-based pipeline editor with an inlined topo-sort executor; **zero** subprocess, event-emission, or sidecar plumbing; single-mutex SQLite in Rust; one global streaming slot in `messageStore`; no tests, no lint; `fork_session` silently drops `tool_calls`; `runStreamLoop` has no recursion cap. Audit: `docs/research/verdant-audit.md`.

**Where this spec departs from the ChatGPT thread (deliberately):**
1. **Letta is not a foundation or a first-class runtime.** It is one more harness with its own memory; it becomes an ACP arm later (`@letta-ai/letta-acp`) if the ledger shows value. Out of MVP.
2. **T3 Code is not the execution plane.** It is "very very early", closed to contributions, an Electron app with its own server, and exposes none of the data the router needs. Three thin adapters (Claude SDK, Codex app-server, generic ACP) are less code than wrapping it.
3. **Router and learning come first, not at Stage 7/9.** The research says the UI is commodity and the policy loop is the only defensible piece; the MVP ships the ledger, leaderboard, router-in-shadow-mode, and duels on day one.
4. **No "Intelligence Registry" with advertised capability scores** (`coding: 0.96`). Arms carry hard capability flags (shell/browser/vision/mcp) and *observed* posteriors only.
5. **Gemini CLI and Antigravity are not MVP adapters.** Gemini CLI has no subscription path anymore; Antigravity wrapping is a ban risk with no approval brokering. Antigravity is a named, opt-in, post-MVP adapter with the risk stated in the UI.
6. **The core is TypeScript, not Rust.** Claude Agent SDK, Codex SDK/app-server types, Copilot SDK and ACP SDK are all TS-native. Rust stays the Tauri shell. No IPC machinery is built.
7. **Creative tools, "taste/CreativeContext", agent memory, remote/mobile, and the "agent OS" framing are out of MVP** and listed as deferred with their entry conditions.

## 2. Goals / non-goals

**Goals (MVP):**
- G1 Run a task on Claude Code, Codex, or a local model (via OpenCode+Ollama over ACP) from one UI/CLI, in an isolated worktree, with streamed events and brokered approvals.
- G2 Grade every run automatically (tests before/after, typecheck, lint) plus user verdict; persist to a ledger.
- G3 Your-own-leaderboard: per repo × task domain, Bayesian pass-rate with credible interval per arm, public prior shown as a ghost, cost in tokens/quota and wall-clock.
- G4 Router: hard filters → Beta-Thompson over (arm, domain, repo-scale) with shrinkage + forgetting → utility with quota/latency penalties; modes rule/shadow/live; every recommendation explained.
- G5 Quota-aware dispatch: Codex windows read exactly via RPC; Claude estimated from ledger + rate-limit signals; recommendations degrade gracefully toward local when a window is near exhaustion.
- G6 Duel mode: two arms, two worktrees, same task; winner by tests then user; ledger + posterior update; system suggests duels where posterior overlap is largest.
- G7 Chains with receipts: plan→implement→verify→review as a first-class arm with per-role token accounting and equal-budget comparison in the leaderboard.
- G8 Human approval before anything reaches the base branch; discard is one click.

**Non-goals (MVP):** another chat UI; an OpenAI-compatible proxy; any token lifting; Antigravity/Gemini/Copilot/Letta adapters; Blender/ComfyUI/browser tools; remote/mobile; OTel export; Harbor integration; LinTS/neural router; agent memory; packaging the daemon as a Tauri sidecar installer.

## 3. Architecture

```
┌─────────────────────────── verdant (Tauri 2 + React, existing) ───────────────────────────┐
│  existing: chat · projects · personas · knowledge graph · canvas · pipelines               │
│  new pages: /tasks/new · /runs/:id · /duels/:id · /leaderboard · /arms                    │
│  new store: coreStore  ── WebSocket JSON-RPC ──►                                           │
└──────────────────────────────────────────────────┼────────────────────────────────────────┘
                                                   │ ws://127.0.0.1:<port> + capability token
┌──────────────────────────── core/ (Node 26, TypeScript, one npm workspace) ─────────────────┐
│  daemon/      rpc server · event bus · auth token · CLI (`verdant run|duel|leaderboard|arms`)│
│  adapters/    AgentBackend contract                                                         │
│     claude.ts  → @anthropic-ai/claude-agent-sdk (spawns local `claude`)                     │
│     codex.ts   → `codex app-server` stdio JSON-RPC (generated TS types, pinned to version)  │
│     acp.ts     → @agentclientprotocol/sdk client (opencode today; copilot/gemini/letta later)│
│  runtime/     worktree · run lifecycle · permission broker · workflow (chain) · duel         │
│  verify/      detect + run tests/typecheck/lint before & after → score components           │
│  ledger/      SQLite (node:sqlite) core.db: runs · arms · scores · duels · quota · events    │
│  policy/      featurize · priors · router (Beta-TS, shrinkage, forgetting, modes) · quota    │
│               sensors · leaderboard · explain                                               │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
            │                     │                        │
     claude binary          codex binary            opencode (ACP) → Ollama (qwen3-coder:30b)
     (user's Max login)     (user's ChatGPT login)   (local, free)
```

**Boundary rules.** The core never imports from `src/`; the UI touches the core only through `coreStore` (RPC). The core owns `core.db`; Verdant's Rust side and `verdant.db` are untouched (no new migration, no schema coupling). Adapters own integrations; `runtime/` owns execution; `policy/` owns decisions; the UI owns experience. Adapters never see tokens: each spawns the official binary, which reads its own credentials.

**Why a separate daemon process:** the Tauri webview cannot spawn Node SDKs; the Rust side has no subprocess/event plumbing and a single-mutex DB; a daemon is testable headless with the CLI and survives UI reloads. In dev it is started by `npm run core`; Tauri sidecar packaging is deferred.

### 3.1 AgentBackend contract (the one interface everything implements)

```ts
interface AgentBackend {
  id: 'claude' | 'codex' | 'acp';
  detect(): Promise<{ installed: boolean; version?: string; loggedIn: boolean; models: ModelInfo[]; caps: Caps }>;
  start(req: RunRequest, sink: (e: RunEvent) => void): Promise<RunHandle>;
  quota?(): Promise<QuotaSnapshot[]>;            // codex: exact; others: undefined
}
interface RunRequest { runId; cwd; prompt; model?; effort?; appendSystem?; permissions: PermissionPolicy;
                       mcpServers?; resume?: SessionRef; outputSchema?; maxBudget?: { tokens?: number; usd?: number } }
interface RunHandle { approve(requestId, decision: 'allow'|'allow_session'|'deny', reason?): void;
                      interrupt(): Promise<void>; session: SessionRef; done: Promise<RunResult> }
type RunEvent =
  | { t:'init'; session; model; tools: string[] }
  | { t:'text'; delta } | { t:'thinking'; delta } | { t:'plan'; text }
  | { t:'tool_call'; id; name; input } | { t:'tool_result'; id; output; ok }
  | { t:'file_change'; path; kind }
  | { t:'permission_request'; id; kind: 'command'|'edit'|'network'|'other'; detail; default: 'allow'|'deny' }
  | { t:'usage'; input; output; cacheRead; costUsd? }
  | { t:'rate_limited'; retryMs } | { t:'error'; message; fatal }
  | { t:'done'; status: 'ok'|'error'|'interrupted'|'timeout'; usage; permissionDenials: string[] };
```

Mapping: Claude → SDK `query()` with `canUseTool` → `permission_request`; `interrupt()`; `resume`/`forkSession`; `supportedModels()`; `getContextUsage()`. Codex → one long-lived `app-server` process, `thread/start` per run (`sandbox: workspace-write`, `approvalPolicy: on-request`), `turn/start`, `item/*/requestApproval` → `permission_request`, `turn/interrupt`, `thread/tokenUsage/updated`, `account/rateLimits/read`. ACP → `session/new` with `cwd`, `session/prompt`, `session/request_permission` → `permission_request`, `session/cancel`, `usage_update`, `session/set_config_option` for model.

**Permission broker (shared):** policy `safe` = auto-allow reads and edits inside the run's worktree and command prefixes from an allow-list (`git status|diff|log`, `npm test|run`, `cargo test|check`, `pytest`, `tsc`, `eslint`); everything else surfaces to the UI with a 10-minute timeout → deny. `ask` = everything surfaces. `auto` (CLI/duels) = allow-list allow, rest deny. Never `bypassPermissions` / `danger-full-access` / `--dangerously-skip-permissions`.

### 3.2 Run lifecycle

1. `tasks.create{repo, prompt, armId?|'auto', mode: single|duel|chain}` → featurize → router recommendation + explanation (UI shows it; user can override).
2. `runtime.worktree.create(repo, runId)` → `git worktree add -b verdant/<runId> <wtRoot>/<runId> <base>`; record `git_head_before`.
3. `verify.baseline(wt)` → detect commands (package.json scripts `test|typecheck|lint`, `Cargo.toml` → `cargo test/check`, `pyproject`/`pytest.ini` → `pytest`), run with timeouts, store `tests_before`.
4. `adapter.start()` → events streamed to ledger `events` and to subscribers; approvals brokered.
5. On `done`: `git add -A && git commit -m "verdant: <runId>"` in wt; `verify.after(wt)` → `tests_after`, `typecheck_ok`, `lint_delta`; diff captured (`git diff <base>..HEAD`); score components written; reward scalar computed (§4.3); posterior updated (live/shadow/rule all update).
6. User: **Approve** → squash-merge into base if the main checkout is clean, else offer `git apply` patch + instructions; **Discard** → `git worktree remove --force` + branch delete; **Grade** (0/0.5/1) optional override.

### 3.3 Duels and chains

- **Duel:** two worktrees from the same base, two arms, same prompt, run in parallel (two Codex threads share one app-server; two Claude processes; ACP two sessions). Winner: more tests passing → else typecheck/lint → else user picks in side-by-side diff view → else tie. Writes `duels` row; winner gets r=1, loser r=0 (+ component scores) in their posteriors. **Suggestion rule:** when the top-2 eligible arms' Beta posteriors overlap (|Δmean| < pooled sd) and no quota window > 70%, the New Task screen offers "Duel these two".
- **Chain:** `workflow` JSON `[ {role:'plan', arm}, {role:'implement', arm}, {role:'verify', arm:'tests'}, {role:'review', arm?} ]`. Each role is a child run (`parent_run_id`) in the *same* worktree; the planner's final text is injected as the implementer's spec; review is advisory (comment), never the gate. The chain is an `arms` row (`harness:'chain'`) with its own posterior; the leaderboard shows chain total tokens next to the single-arm median for the same bucket.

## 4. Policy layer

### 4.1 Features (computed locally, < 1 s, no model call)
`domain` (10-way keyword rules: generate, algorithm, bugfix, completion, refactor, data, multilang, understand, tests, agentic), `language` (extension histogram of repo or named files), `repo_scale` (S/M/L by file count + LOC), `scope` (S/M/L by files/identifiers named in prompt + `git grep` hits), `tests_present` (bool, and green at baseline), `needs_browser|vision|network` (keywords/attachments), `risk` (touches auth/payments/migrations/CI/secrets paths or destructive verbs), `prompt_len` bucket. Plus per-arm state: quota fraction + reset time, recent p50 latency, local GPU busy.

### 4.2 Router
- Arms: `claude:<model>`, `codex:<model>`, `local:opencode/qwen3-coder`, plus user-defined chains. Hard filters: not installed/logged in; quota window ≥ 95%; needs_browser and arm lacks it; risk=high and policy=auto.
- Posterior key: (arm, domain, repo_scale) → shrink toward (arm, domain) → (arm) → prior. Implementation: effective counts = own counts + w₁·parent + w₂·grandparent (w = 0.5, 0.25), all counts decayed with half-life 8 weeks.
- Priors: `core/policy/priors.json`: pseudo-counts per (arm, domain); default Beta(3,3); user-favourite Beta(6,2); editable in `/arms`.
- Utility: `u = sample(Beta) − 0.3·quota_pressure − 0.1·latency_norm`. Modes: `rule` (argmax of prior means, no sampling), `shadow` (act on rule, log TS choice + counterfactual), `live` (act on TS). Auto-promotion to `live` when ≥ 50 outcomes and the TS counterfactual win-rate on matched contexts + duels ≥ the rule's (one-sided binomial, α=0.2), else stays shadow; user can force either.
- Explanation object returned with every recommendation: per eligible arm `{mean, ci95, n_effective, quota, latency, penalties, sampled}` and the one-line reason.

### 4.3 Reward (components stored separately; scalar is a view)
```
if tests_present:  r = 1.0·tests_after_pass && !regressed(tests_before→after)
else:              r = 0.6·typecheck_ok + 0.2·(lint_delta ≥ 0) + 0.2·user_approved
r = user_grade if set (0 / 0.5 / 1)
duel: winner 1, loser 0, tie 0.5 (recorded as score name 'duel_result')
```
Deferred reward signals (named, not MVP): `kept_after_7d` (git blame survival), `rerun_elsewhere_24h` (implicit reject).

### 4.4 Quota sensors
- Codex: `account/rateLimits/read` → `{usedPercent, resetsAt}` per window (5h/weekly) — exact; polled before dispatch and every 5 min.
- Claude: no API. Estimate = ledger token sum over trailing 5 h / 7 d vs a user-entered budget estimate; `rate_limited` events set pressure to 1.0 until `retryMs` elapses. Shown as "estimated". (Upgrade path: parse `~/.claude` usage files as Orca/ccusage do — undocumented format, deferred.)
- Local: pressure = 0; latency from recent runs; "GPU busy" if another local run is active.

## 5. Ledger (SQLite, `core.db`, owned by the daemon)

```sql
CREATE TABLE arms (arm_id TEXT PRIMARY KEY, harness TEXT, harness_version TEXT, model TEXT, model_family TEXT,
  config JSON, workflow JSON, caps JSON, retired_at TEXT);
CREATE TABLE runs (run_id TEXT PRIMARY KEY, parent_run_id TEXT, role TEXT, started_at TEXT, ended_at TEXT,
  repo_id TEXT, base_ref TEXT, git_head_before TEXT, git_head_after TEXT, worktree TEXT,
  task_text TEXT, task_features JSON, arm_id TEXT, policy_version TEXT, policy_mode TEXT,
  chosen_by TEXT, policy_counterfactual TEXT, posterior_snapshot JSON, session_ref TEXT,
  input_tokens INT, output_tokens INT, cache_read_tokens INT, cost_usd REAL,
  quota_window TEXT, quota_cost REAL, wall_ms INT, tool_calls INT, turns INT,
  exit_status TEXT, merge_status TEXT);          -- pending|approved|discarded|patched
CREATE TABLE scores (score_id TEXT PRIMARY KEY, run_id TEXT, name TEXT, value REAL, data_type TEXT,
  source TEXT, observed_at TEXT, comment TEXT);
CREATE TABLE duels (duel_id TEXT PRIMARY KEY, task_hash TEXT, run_a TEXT, run_b TEXT, winner TEXT,
  decided_by TEXT, decided_at TEXT);
CREATE TABLE quota (provider TEXT, window TEXT, observed_at TEXT, used_fraction REAL, resets_at TEXT, source TEXT);
CREATE TABLE events (run_id TEXT, seq INT, ts TEXT, type TEXT, payload JSON, PRIMARY KEY(run_id, seq));
CREATE TABLE posteriors (arm_id TEXT, domain TEXT, repo_scale TEXT, alpha REAL, beta REAL, updated_at TEXT,
  PRIMARY KEY(arm_id, domain, repo_scale));
```
`runs`+`scores` map 1:1 onto Langfuse traces+scores and Harbor `reward.json`; OTel span export is a deferred adapter over `events`.

## 6. UI (Verdant additions; reuse shell, stores pattern, ui/*, ConfirmModal, Sidebar)

- **/tasks/new** — repo picker (existing project or folder), prompt, mode (single/duel/chain), arm = router recommendation card with "why" (means + CIs + quota bars) and override dropdown; "Duel these two" suggestion when applicable.
- **/runs/:id** — live event stream (text, tool calls collapsed, file changes), inline permission prompts, usage ticker, verifier results (before/after), unified diff (simple coloured `<pre>`, no dep), Approve / Discard / Grade.
- **/duels/:id** — two run columns + side-by-side diffs + verifier table; "Pick A / Pick B / Tie".
- **/leaderboard** — repo × domain grid: per arm mean ± CI, n, median tokens, median wall-clock; chain rows with equal-budget comparison; public-prior ghost bar; filter by repo/domain/arm; policy mode badge + promote/demote control.
- **/arms** — detected harnesses (installed/version/logged-in/models), quota gauges, priors editor, local model setup status, policy settings.
- `messageStore` is untouched; core streaming lives in `coreStore` keyed by runId (sidesteps the global-slot blocker).

## 7. CLI (`core/cli`): `verdant arms` · `verdant run <repo> "<task>" [--arm X|auto] [--auto]` · `verdant duel <repo> "<task>" --arms a,b` · `verdant chain <repo> "<task>" --workflow default` · `verdant leaderboard [--repo]` · `verdant approve|discard <runId>`. Talks to the daemon; enables headless e2e.

## 8. Testing (stdlib: `node --test`, TS type-stripping; no framework)
- Unit: Beta update/shrinkage/forgetting/auto-promotion; featurizer on fixture repos; verifier command detection + output parsing; reward; worktree create/merge/discard on a temp repo; permission broker; RPC framing.
- Adapter contract tests against fakes (a fake ACP agent process; recorded Codex app-server transcripts; recorded Claude SDK message streams).
- E2E (skipped unless the CLI is detected + logged in): one "edit a file and run tests" run per adapter; one duel; one chain.
- Ponytail rule: every non-trivial module ships with the one test that fails if its logic breaks.

## 9. Phase 0 gate (first tasks of the plan; results reported, never papered over)
P0.1 `claude auth login` done by the user → Node script runs SDK `query()` with `canUseTool` in a temp worktree, edits a file, returns usage. P0.2 Node script drives `codex app-server`: initialize → thread/start → turn/start → answers one `requestApproval` → `turn/completed` + `account/rateLimits/read`. P0.3 Install Ollama + `qwen3-coder:30b` and OpenCode; Node ACP client → `opencode acp` → session/prompt → usage_update. Each gate is a checked-in script under `core/scripts/p0-*.ts`.

## 10. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Anthropic re-meters subscription programmatic use | Cost model already tracks tokens; router's utility accepts a per-arm $/token; UI shows Claude quota as "estimated"; no token lifting anywhere |
| Codex app-server version skew | Generated types pinned to installed version; `detect()` records version; regenerate script; fallback `codex exec --json` |
| Too little personal data to beat rules | Priors-first design; shadow mode with measured counterfactual; duels for information; leaderboard shows n and CIs honestly |
| Windows isolation | Worktrees + each CLI's own sandbox; no Windows Sandbox (Home edition); long paths enabled, short worktree root |
| Redundancy with Orca et al. | UI stays minimal; all effort on ledger/router/duels/chains; CLI makes the policy layer usable without the UI |
| Verdant debt (no tests, global streaming slot) | Core is additive behind a boundary; two pre-existing bugs fixed first (`fork_session` columns, `runStreamLoop` cap) |

## 11. Deferred (named, with entry condition)
- Antigravity `agy` adapter (opt-in; after written Google guidance or explicit user acceptance of ban risk).
- Copilot via ACP / SDK (when `copilot` is installed; ~200 lines on the ACP adapter).
- Letta via `@letta-ai/letta-acp` (when persistent agent memory is wanted).
- Harbor runner for replayable private benchmarks (warm-start probe once ≥ 10 tasks with tests exist).
- `kept_after_7d` / `rerun_elsewhere_24h` delayed rewards; LinTS upgrade at ≥ 500 outcomes.
- OTel GenAI export; Tauri sidecar packaging; remote/mobile; creative tools (ComfyUI/Blender via MCP); CreativeContext.

## 12. Decisions requested (answer changes the work)
1. **Code location:** `core/` workspace inside the `verdant` repo (recommended) vs a new repo.
2. **Local stack:** Ollama + `qwen3-coder:30b` + OpenCode-over-ACP (recommended, proven tool-calling) vs llama-server + Qwen3.8-27B (newest, more setup).
3. **Antigravity:** excluded from MVP (recommended) vs included opt-in now with the ban-risk warning.
4. **Prerequisite on you:** run `claude auth login` in a terminal before Phase 0.
If no objection, the recommended options are taken.
