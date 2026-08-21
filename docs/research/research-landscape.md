# Competitive landscape: local-first multi-agent "intelligence source" cockpit

Research date: 2026-08-21. Written incrementally; sections marked TODO were not yet reached.

Method: primary sources first (repo READMEs, official docs, release pages, GitHub API for stars/activity),
vendor pages treated as "claims", blogs/listicles as "being said". Dates observed are noted per item.
Where a figure comes from a secondary source or a fetch failed, it is flagged inline.

## 0. Status log
- 2026-08-21: skeleton created.
- 2026-08-21: §1a auth policy, §1b ~60 projects, §2 matrix, §3 gap, §4 components, §5 worries, §6 unreachable, §7 sources written. Research stopped at saturation (last three search rounds returned only known projects).

## 1a. Auth-boundary ground truth (verified primary sources, 2026-08-21)

This constrains the whole design, so it goes first.

**Anthropic (Claude Pro/Max).** The official Claude Code legal page (code.claude.com/docs/en/legal-and-compliance, fetched 2026-08-21) says, verbatim: OAuth authentication "is intended exclusively for purchasers of Claude Free, Pro, Max, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications", and developers "including those using the Agent SDK, should use API key authentication". "Anthropic does not permit third-party developers to offer Claude.ai login or to route requests through Free, Pro, or Max plan credentials on behalf of their users." The Register (2026-02-20, independent press) reports server-side rejection of subscription OAuth outside Claude Code began 2026-01-09, docs were clarified 2026-02-19, and OpenCode removed its Claude-subscription path after "anthropic legal requests"; secondary sources (GIGAZINE, dev.to) add a 2026-04-04 enforcement date — I did not find a primary Anthropic post for that date, treat it as reported-not-verified.
  - Practical consequence: the ONLY compliant way to spend a Max subscription from a cockpit is to run the real `claude` binary (interactive PTY, or headless `claude -p --output-format stream-json`, or Claude Code's own ACP mode if/when it ships one) as the user's own process on the user's own machine. Anything that lifts the OAuth token into another HTTP client (CLIProxyAPI-style, Agent SDK with OAuth) is out.
  - Open question I flag in §6: the ACP adapter `@agentclientprotocol/claude-agent-acp` (used by Zed, JetBrains, OpenHands) is built on the Agent SDK; OpenHands' docs (fetched 2026-08-21) say it reads `~/.claude/.credentials.json` subscription login first. Whether Anthropic tolerates that adapter specifically is something to verify before relying on it.

**OpenAI (ChatGPT Plus/Pro -> Codex).** help.openai.com article 11369540 returned 403 to my fetcher (not read). Secondary reporting (explainx.ai, MindStudio — both low-tier) says OpenAI explicitly enabled Codex OAuth ("Sign in with ChatGPT") for OpenClaw, i.e. a more permissive stance than Anthropic. Zed's docs (fetched 2026-08-21) list "ChatGPT login" as a supported auth path for the Codex ACP agent. Letta Code's provider table (docs.letta.com, fetched 2026-08-21) lists "ChatGPT Plus/Pro: Subscription" as a supported provider — so at least two third-party harnesses openly ship ChatGPT-subscription login for Codex models. openai/codex discussion #8338 asks whether forking Codex CLI affects ToS with ChatGPT sign-in — not read in full.

**Google (Gemini CLI / Antigravity on Google AI Pro).** Gemini CLI is Apache-2.0 and ships a first-party `--acp` mode (OpenHands docs). Antigravity 2.0 (antigravity.google blog, 2026-05-19) is a standalone desktop app + CLI + SDK; the blog does not mention driving third-party agents. Secondary sources claim the desktop app offers Claude Sonnet/Opus 4.6 and GPT-OSS-120B as model choices — that is Google brokering models, not the user's own Anthropic subscription.

**GitHub Copilot CLI.** Letta lists "GitHub Copilot: Subscription (local only)" as a provider. Copilot CLI repo is source-available (license NOASSERTION on GitHub). ACP support for Copilot CLI exists (Zed registry lists Copilot).


**UPDATE to Anthropic section (verified 2026-08-21, supersedes the Feb-2026 picture above).** Anthropic's help-center article "Use the Claude Agent SDK with your Claude plan" (support.claude.com/en/articles/15036540, fetched 2026-08-21) says, as of 2026-06-15: "We're pausing the changes to Claude Agent SDK usage described below. For now, nothing has changed: Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription's usage limits." The paused plan (announced 2026-05-14; Zed blog 2026-05-14, updated 06-16) would have moved Agent SDK, `claude -p`, GitHub Actions and "third-party apps that authenticate with your Claude subscription through the Agent SDK" onto a separate "Agent SDK credit" ($20/$100/$200 per month by tier). Two things follow:

1. Anthropic now explicitly *names* "third-party apps that authenticate with your Claude subscription through the Agent SDK" as a recognised usage surface. A cockpit that drives Claude via the official Agent SDK / `claude -p` / the `claude-agent-acp` adapter on the user's own machine, with the user's own login, is on the sanctioned side of the line (Zed engineer on claude-agent-acp issue #337, 2026-05-16: "anthropic finally cleared this up ... we have the official path forward"). The Feb-2026 legal-page language ("does not permit third-party developers to offer Claude.ai login or to route requests through ... credentials on behalf of their users") is still live and targets hosted services brokering *other people's* subscriptions and token-lifting proxies. The proxy category is exactly what the brief forbids: router-for-me/CLIProxyAPI (48.2k stars, MIT, "Wrap Antigravity, ChatGPT Codex, Claude Code, Grok Build as an OpenAI/Gemini/Claude-compatible API service") and lidge-jun/opencodex (10.6k) are the reference examples of what NOT to build.
2. Billing for programmatic subscription use is explicitly *unsettled*: Anthropic "will share advance notice before any future change." Any design must treat subscription-funded programmatic Claude as a cost that may become metered at API list price. OpenClaw's docs (openclaw/openclaw docs/concepts/oauth.md, fetched 2026-08-21) record the same reading: "Anthropic staff told us this usage is allowed again, so OpenClaw treats Claude CLI reuse and `claude -p` usage as sanctioned ... unless Anthropic publishes a new policy."

**Driving mechanisms that exist today (verified 2026-08-21):**
- Claude Code: interactive PTY; `claude -p --output-format stream-json`; Agent SDK (TS/Python); `@agentclientprotocol/claude-agent-acp` (Apache-2.0, 2.4k stars, built on the Agent SDK; ACP registry calls it "Zed's SDK adapter"). No native `claude --acp` flag found.
- Codex: `codex app-server` JSON-RPC 2.0 over stdio/WebSocket (InfoQ 2026-02; T3 Code docs: T3 launches `codex app-server` per session and notes protocol skew between Codex versions breaks the handshake); `codex exec --json`; `@zed-industries/codex-acp` (repo archived 2026-07-22; OpenHands docs still reference it — adapter status unclear). ChatGPT-plan OAuth is the normal login and OpenAI explicitly allows it outside the Codex CLI (OpenClaw docs; Letta lists "ChatGPT Plus/Pro: Subscription").
- Gemini CLI: `gemini --acp` first-party; `-o stream-json` headless.
- Copilot CLI: first-party ACP (public preview per ACP registry).
- Cursor: `agent` CLI, first-party ACP.
- OpenCode: first-party ACP; `opencode serve` HTTP; desktop beta.
- ACP registry (agentclientprotocol.com/get-started/agents) also lists first-party ACP for Goose, Cline, Kiro, Hermes, OpenClaw, Qwen Code, Kimi CLI; Pi via community adapter. openclaw/acpx (MIT, 3.1k) is a headless ACP client with NDJSON output, `acpx flow run` TypeScript workflows and `acpx compare` (one prompt across multiple agents).

## 1b. Per-project notes

Format per entry: what | licence | maturity (GitHub API, 2026-08-21) | agents and HOW | BYO-subscription | routing | chaining | learning/ledger | isolation | remote | scope | Windows.

### A. Desktop / web control surfaces for CLI agents (the brief's product shape)

**Orca (Stably)** — stablyai/orca. "ADE for a fleet of parallel agents. Run any coding agent with your own subscriptions." MIT, 50.5k stars, pushed 2026-08-21, ships daily. Claude Code, Codex, Grok, Cursor, Copilot, OpenCode, MiMo, Amp, OpenClaw, Pi — "if it runs in a terminal, it runs in Orca" (PTY). Worktree per agent; "fan one prompt across five agents — compare the results and merge the winner" (manual diff review, no scoring recorded per docs fetched 2026-08-21); **account switcher + usage tracking reads `~/.claude`, `~/.codex` etc. on disk and shows 5h/daily/weekly windows, 80% warnings, inferred cost** — no automatic quota-based routing. SSH worktrees, iOS/Android companion, `orca` CLI, computer use, design mode. Windows: download page lists it (not individually verified). Routing/chaining/learning: none.

**Multica** — multica-ai/multica. "Assign issues to Claude Code, Codex, Cursor and 17 more coding agents like teammates." Licence NOASSERTION on GitHub (custom), 47.2k stars, pushed 2026-08-21; Go; web + desktop (macOS/Windows/Linux) + iOS from source; self-host via Docker/Helm, cloud at multica.ai. 23 agent CLIs driven by a daemon on your machine. **Squads**: an LLM "leader" reads context and @-mentions members (docs fetched 2026-08-21: routing is prompt-rule driven — "send DB work to Alice" — cost/quota/past outcomes not considered). Execution log replays every tool call; token usage per run/agent/issue; review gates; retries. Ledger exists (audit trail) but no learned policy.

**Agent Orchestrator / AO** — Untrivial-ai/agent-orchestrator. Desktop app + `ao` CLI + local daemon; "worker" = one task, one agent, one worktree; a persistent *project orchestrator agent* plans and spawns workers; Kanban derived from PR/CI/review facts; isolated browser profile per worker. Apache-2.0, 9.7k, pushed 2026-08-21, Go + Electron, Windows exe. 26 agents; user (or the orchestrator LLM) picks agent + model per worker — no outcome-based policy; CI/review feedback routed back to the owning worker. Learning/ledger: none stated.

**T3 Code** — pingdotgg/t3code. "Agent harness control surface": Electron + web + iOS/Android. MIT, 19.9k, pushed 2026-08-21, README: "very very early", big contributions not accepted. Codex (via `codex app-server`), Claude Code, Cursor CLI, Grok Build, OpenCode — "works with your subscriptions ... if they're set up on your computer." Multiple accounts per provider. Remote access from phone. No routing, chaining, learning, or worktree-per-task. Windows: winget.

**Paseo** — getpaseo/paseo. Daemon + desktop/web/iOS/Android/CLI; Claude Code, Codex, Copilot, OpenCode, Pi; `paseo run --provider claude/opus-4.6 --worktree ...`; TypeScript SDK; E2E-encrypted relay for phone pairing; no telemetry. 14.5k, pushed 2026-08-21; licence: custom (awesome-list says AGPL-3.0; LICENSE file is a mixed "portions licensed as follows" — check before depending). Routing: manual per run. Learning: none.

**Superset** — superset-sh/superset. macOS "agentic IDE" for 100+ parallel CLI agents in worktrees; automations on a schedule; remote hosts; CLI/SDK/MCP. Elastic License 2.0 (not OSI), 13.2k, pushed 2026-08-21. macOS only.

**Emdash** (generalaction, YC W26) — Apache-2.0, 5.5k, pushed 2026-08-21. Worktree per task; auto-detects Claude Code, Codex, Cursor, OpenCode, Amp, Devin, Qwen Code, Droid, Copilot; installs lifecycle hooks in each agent's config to track status; issue intake (Linear/GitHub/Jira...); SSH; local SQLite. Windows MSI. No routing/chaining/learning.

**Traycer** — traycerai/traycer. MIT, 1.2k, pushed 2026-08-21. BYOA (Claude Code, Codex, Cursor, OpenCode, custom) or Traycer's own inference subscription; "unified context" shared across providers (switch model inside the same agent); agent-to-agent loops (debate/peer review); Epic mode; team boards. Routing: manual. Learning: none.

**Agent Teams AI** — 777genius/agent-teams-ai. AGPL-3.0, 2.0k, pushed 2026-08-21; Windows exe. Teams of role agents across Claude Code, Codex, OpenCode, Cursor, SuperGrok, Copilot, Z.AI, MiniMax, Kiro; agents message and review each other; **token analytics across teams/agents/tasks/models/runtimes/runs, monthly budgets with 80/100% alerts, hard caps for scheduled runs**; context-consumption monitor. Roadmap: lead agent routes requests by voice. Routing: LLM lead / manual; no outcome learning.

**Nimbalyst** (MIT, 1.5k; Crystal was folded into it) — visual WYSIWYG workspace + session kanban + tasks; Codex, Claude Code, OpenCode/Copilot alpha; mobile; extension editors. Windows yes. No routing/chaining/learning.

**Codeg** (xintaofei/codeg, 2.9k) — aggregates sessions of 14 CLIs + any ACP agent, main agent delegates to sub-agents of other types, unattended to-do board per branch; desktop/server/Docker + iOS/Android. Sponsors are Chinese API-relay services (Codeg itself isn't a relay).

**golutra** (3.8k, Tauri, Win/mac/Linux, solo dev, custom licence) — wraps Claude/Gemini/Codex/OpenCode/Qwen/OpenClaw/any CLI; workflow templates explicitly beyond coding (novel writing, video production, Xiaohongshu); EverOS memory; roadmap "CEO agent running a month unsupervised". No routing/learning.

**CodePilot** (op7418, BSL-1.1, 6.4k) — 17+ API providers, uses Claude Code CLI as engine; general-purpose desktop (persona memory, Telegram/Discord bridge, image gen, cron, cost charts). API-key oriented. Windows yes.

**desktop-cc-gui / ccgui** (4.1k, Tauri 2) — Claude Code, Codex, Gemini CLI, OpenCode, DeepSeek Harness adapters; "Context Ledger", project map, budget thresholds (visual only). Windows yes.

**AionUi** (iOfficeAI, Apache-2.0, 32.2k) and **Eigent** (eigent-ai, Apache-2.0, 15.1k, CAMEL-based "open-source Cowork") — general-purpose cowork desktops; AionUi runs OpenClaw/Hermes/Claude Code/Codex/OpenCode + 20 CLIs with built-in agent, cron, IM bridges, cross-platform. Both are "beyond coding" incumbents, neither does cross-agent routing policy.

**Conductor** (closed, Mac-only, free, BYO subscription; v0.82.0 at fetch) — worktree parallelism for Claude Code/Codex/Cursor. Unusable on Windows.
**Augment Intent** (closed, beta 2026-02-26 per Augment's own pages) — coordinator → specialists (own branches) → verifier; BYOA Claude Code/Codex/OpenCode. Closest commercial match for chaining; Augment-centric.
**cmux** (macOS Swift, GPL, 26.3k) and **herdr** (Rust, Apache-2.0, 31.3k, Windows installer; "runtime your coding agents live on": always-on server owns the terminals, status working/blocked/idle, socket API, agents spawn/prompt each other) — terminal multiplexers; herdr is a plausible *component* for PTY ownership on Windows.

### B. Terminal session managers

Claude Squad (AGPL-3.0, 8.3k, tmux) · ccmanager (MIT, 1.2k, no tmux, per-CLI state detection, Node) · Agent of Empires (MIT, 3.1k, Rust, Docker sandboxing, ACP-rendered mobile view, HTTP API; "Windows is not supported") · hcom (MIT, 460, Rust, Windows native: hooks into Claude/Codex/OpenCode/Kilo/Pi/Antigravity/Cursor/Kimi/Gemini/Copilot so agents message/observe/spawn each other via local SQLite; collision detection). None route, chain by policy, or learn.

### C. Orchestrators / workflow engines over CLI agents

**Bernstein** — sipyourdrink-ltd/bernstein. Apache-2.0, 944 stars, pushed 2026-08-21, beta, solo-maintained, Python 3.12. **No LLM in the coordination loop** (one decompose call, then plain Python; replayable task graph); **journal on every run, always-on lineage spine, opt-in HMAC-chained audit log, Ed25519-signed run receipts verifiable offline**; worktree per coding task behind merge gates; artifact-contract tasks for non-code deliverables; `bernstein bench run --reliability k` → pass^k floor sealed in a receipt; 40+ CLI adapters; "failed tasks get retried or routed to a different model" (static rule). TUI + browser dashboard. Windows not mentioned. Closest existing *ledger*; no learned routing.

**Claudexor** — razzant/claudexor. MIT, 418 stars, pushed 2026-08-21, v3.8.0, CLI + macOS app, no telemetry. "Local-first control plane for the AI coding agents you already pay for": Codex, Claude Code, Cursor, OpenCode, Antigravity + raw API adapters behind one typed interface; **best-of-N races across harness families with independent cross-family reviewers and arbitration; typed cost/quota/auth facts ("unknown cost is never $0"); credential profiles = multiple subscription accounts per vendor; live subscription-quota tracking from vendor usage sources (Antigravity, Claude, Codex) and an opt-in policy that rotates a spent account out on typed vendor limits.** Deterministic gates, protected paths. This is the closest existing thing on the *quota-pressure* and *cross-family verification* axes. macOS app only; learning from history: not claimed (see grep in §6).

**zeroshot** — the-open-engine/zeroshot. MIT, 1.7k, pushed 2026-08-21. Conductor classifies each task (TRIVIAL/SIMPLE/STANDARD/CRITICAL × INQUIRY/TASK/DEBUG) with a junior model escalating to senior when UNCERTAIN; executor in isolated worktree/Docker; **independent verifier that must reproduce failures**; every step in a crash-safe SQLite ledger; Claude/Codex/Gemini/OpenCode CLIs, no keys stored. "Linux and macOS today; Windows is deferred." Routing is rule-based on classification, not on history.

**h5i** — h5i-dev/h5i. Apache-2.0, 538, Rust. Git-backed zero-trust message board; each agent in its own sandbox (OS-level / rootless Podman / microVM); runs several agents on the same task, peer review, neutral verifier replays/tests each candidate and merges the passing one; run metadata versioned under `refs/h5i/*`. Tournament-per-task, not learned routing.

**outsourcerer** — alexgreensh/outsourcerer. PolyForm Noncommercial (not OSI), 136. Delegates grunt work to the cheapest harness/model you already pay for (Claude Code, Codex, Cursor, Droid, Antigravity, Devin, Hermes, Warp, Cline), carries your skills/MCP servers onto the target engine, keeps a savings "receipt"; "model advisory — benchmark-scored" (public benchmarks, not your history). Windows via Git Bash.

**oh-my-agent** (first-fluke, 1.2k, Windows installer) — Stop-hook gates, anti-circumvention artifact checks, fresh-context judge, **append-only `events.jsonl` stamped with vendor + session id**, `session.quota_cap` per-vendor spend caps, **`oma skills eval` measures skill utility lift vs baseline on held-out tasks**, `model_preset: mixed` hand-assigns vendors per role. Closest *measured learning loop*, but for skills not routing.

**awslabs/cli-agent-orchestrator (CAO)** (Apache-2.0, 1.1k, tmux) — 12 provider CLIs with native auth; flows/workflows; **opt-in self-learning: `report_outcome` (success, 0–100 score, friction notes) → SQLite → retrospector → lessons → operator-gated promotion into agent profiles**. Learns *instructions*, not *agent choice*. tmux → WSL on Windows.

**Aeon** (MIT, 677) — unattended on GitHub Actions; six harnesses behind one `run-harness` contract; **Haiku rates every run 1–5; self-healing loop rewrites underperforming skills**; 75 skills incl. research/productivity. Scores runs but does not route by score.

**OpenAI Symphony** (Apache-2.0, 26.8k, "low-key engineering preview") — Linear/GitHub/Jira issue → isolated Codex app-server run → PR with proof of work; SPEC.md + Elixir reference; Codex-only (forks add other CLIs).
**Gas Town** (MIT, 17.7k) / **Gas City** (1.2k) / **Beads** (MIT, 26.5k, Dolt-backed issue graph) — Mayor/polecats, Refinery merge queue with gates, watchdogs; tmux; heavy.
**Overstory → Warren** (jayminwest; Overstory archived 2026-05-28 with a STEELMAN.md on swarm risks; Warren MIT, 326: self-hosted run control plane with bwrap/Docker/K8s, spend limits, run history with cost/tokens/outcomes; Pi + Claude Code adapters; Linux Docker host).
**Optio** (MIT, 1.0k, K8s) — multi-vendor ticket→PR, "A/B agents on the same task", cost dashboard.
**Omnigent** (Apache-2.0, 9.1k, alpha, Databricks-affiliated per awesome list) — meta-harness over Claude Code/Codex/Cursor/OpenCode/Hermes/Pi/Kiro; **subscription auth done compliantly ("via the official `claude`/`codex` CLIs")**; policies (approval, `cost_budget`, tool limits); cloud sandboxes; Windows degraded (no PTY wrappers, no FS/network sandbox).
**CCCC** (Apache-2.0, 1.1k, Windows wheel) — append-only message `ledger.jsonl`, read/ack semantics, 16 runtimes incl. ChatGPT Web.
**myclaude** (AGPL-3.0, 2.7k, pushed 2026-05-04) — Claude Code slash workflows shelling to Codex/Gemini/OpenCode headless; prompt-rule routing.
**Ralph family** — snarktank/ralph (21.6k), frankbria/ralph-claude-code (9.6k), ralphex (1.4k; Claude Code + Codex review pipeline, `--worktree`, Docker, carries a June-15 billing warning), continuous-claude (1.4k), LoopTroop, wreckit. Fresh-context iteration + file memory; no cross-provider evidence routing.
**DeerFlow** (ByteDance, MIT, 80.5k) and **ruflo/claude-flow** (MIT, 68.6k) — general super-agent harness / swarm meta-harness; large but not cockpits over third-party subscription CLIs (DeerFlow brings its own agent).
**KiroCrew** (AWS, Apache-2.0, 3.1k) — persistent workspace driving `kiro-cli` over ACP; decaying memory hardening into skills. Kiro-only.
**CodeMachine-CLI** (2.5k, pushed 2026-02-25, stale), **fractal** (695), **Agentlas OS** (1.1k), **Loki Mode** (1.0k, BUSL), **OMK** (135, "evidence-gated runner ... routes tasks"), **kodo** (128, SWE-bench verified) — smaller variants of the same pattern.

### D. Multi-model single harnesses (compete on "one agent, many models")

OpenCode (MIT, 199.9k; first-party ACP; dropped Claude-subscription login after Anthropic legal requests) · Letta Code (Apache-2.0, 3.1k; ChatGPT Plus/Pro and Copilot *subscription* providers, Z.ai coding plan, Anthropic/Gemini by API key, Ollama/LM Studio/llama.cpp; `/model` mid-session; self-improving memory; desktop Win/mac/Linux) · Kilo Code (MIT, 27.0k; 500+ models; "Auto Model" = static Opus-for-planning/Sonnet-for-implementation rule; successor to Roo Code, archived 2026-05-15) · Cline (Apache-2.0, 66.6k; `npx kanban` research preview with worktree cards + dependency chains) · Goose (AAIF/Linux Foundation, Apache-2.0, 53.2k; general-purpose; desktop Win/mac/Linux; "use your existing Claude, ChatGPT, or Gemini subscriptions via ACP"; roadmap #6973 → meta-agent orchestrator) · Crush (27.6k, source-available) · Hermes Agent (MIT, 233.9k) and OpenClaw (387.0k; ChatGPT/Codex OAuth + "Claude CLI reuse" sanctioned) — messaging-first personal agents with self-improving skills and first-party ACP · Pi (MIT, 95.0k; minimal worker runtime used by Orca/Warren/Omnigent/AoE) · Agent AFK (Apache-2.0, 52; editable loop with "routing" as code, append-only trace receipt, Telegram).

### E. Vendor platforms (closed; partial coverage)

Codex app (macOS 2026-02-02, Windows 2026-03-04; worktrees, skills, automations, review queue; Codex only) · Antigravity 2.0 (Google I/O 2026-05-19: desktop app + CLI + SDK, scheduled tasks, subagents, "agent teams"; Google-brokered Claude/GPT-OSS models; no third-party harness support mentioned; AI Ultra $100/mo) · Cursor 3.x (cloud background agents, `/multitask`, ≤8 worktree agents; metered) · Devin Desktop (ex-Windsurf, renamed 2026-06-02) / Devin Cloud (ACU-metered) · Warp Oz (2026-02-10; multi-harness Claude Code + Codex + Warp Agent from 2026-05-19; cross-harness "Agent Memory" research preview; Warp credits) · Factory Droid (BYOK incl. local) · Amp (pay-as-you-go) · Zed (ACP client in an editor; threads for Claude/Codex/Gemini/Copilot/Cursor/OpenCode/Pi; each agent owns its own auth) · OpenHands Agent Canvas (MIT, 84.7k; 2026-06-16/18: OpenHands agent + ACP agents Claude Code/Codex/Gemini; Agent Server "owns the subprocess and the credentials", reads subscription logins from `~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.gemini/oauth_creds.json` first; backends local/Docker/VM/K8s/cloud; automations; per-conversation backend/agent selection; no outcome-based routing or cross-agent chaining primitive documented).

### F. Adjacent infrastructure worth knowing

claude-code-router (MIT, 36.8k; routes Claude Code's requests to other providers — proxy category, API-key use only) · Headroom (Apache-2.0, 67.1k; context compression wrapper for any CLI agent) · ccusage (18.1k) and uppinote20/claude-dashboard (556; Claude/Codex/Gemini/Antigravity/z.ai usage in one status line) · SessionWatcher (closed macOS menu bar, multi-provider quota) · Beads (issue graph memory) · artokun/comfyui-mcp (MIT, 643; 178 tools) and Blender MCP — creative-tool MCP surfaces already exist for Claude Code/Codex/Hermes · microsoft/apm (MIT, 3.6k; Agent Package Manager for skills across `.claude/.cursor/.codex/...`) · agentclientprotocol/agent-client-protocol (Apache-2.0, 4.0k).

## 2. Capability matrix

Legend: Y = yes (verified in README/docs) · P = partial · N = no / not found · ? = not verified. "BYO-sub" = uses the user's own Claude/ChatGPT/Google/Copilot subscription *by running the official CLI or vendor-sanctioned SDK/ACP on the user's machine* (not a token proxy). "Learned routing" = picks the agent from the user's own recorded outcomes. "Chain" = plan→implement→verify→review across *different* agents as a first-class construct. "Ledger" = per-run structured record (cost/tokens/outcome) kept locally. "Quota" = reads or acts on subscription rate-limit windows.

| Project (stars, licence) | Agents driven / how | BYO-sub | Per-task agent choice | Learned routing | Chain hetero. agents | Ledger | Quota | Worktree / sandbox | Approval gate | Remote | Beyond coding | Local models | Windows |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Orca (50.5k, MIT) | any CLI via PTY; 10 named | Y | manual; race N | N | N | N (usage only) | P reads `~/.claude`,`~/.codex` windows | worktree | manual merge | SSH + mobile | N | via OpenCode/Pi | ? listed |
| Multica (47.2k, custom) | 23 CLIs via daemon | Y | LLM leader, prompt rules | N | P (squads, LLM-driven) | Y (exec log, tokens) | N | runtime per agent | Y review gates | web/mobile | N | via CLIs | Y |
| Agent Orchestrator/AO (9.7k, Apache) | 26 CLIs, structured chat or native TUI | Y | manual / orchestrator LLM | N | P (orchestrator→workers, CI/review feedback) | N | N | worktree + browser profile | PR review | N | N | via CLIs | Y |
| T3 Code (19.9k, MIT) | Codex app-server, Claude, Cursor, Grok, OpenCode | Y | manual | N | N | N | N | N | permission modes | Y phone | N | via OpenCode | Y |
| Paseo (14.5k, custom) | Claude, Codex, Copilot, OpenCode, Pi | Y | manual (`--provider`) | N | N | N | N | worktree | N | Y E2E relay | N | via OpenCode/Pi | ? |
| Superset (13.2k, Elastic 2.0) | any CLI | Y | manual | N | N | N | N | worktree | manual | Y | N | via CLIs | N (mac) |
| Emdash (5.5k, Apache) | 9 CLIs, hooks | Y | manual | N | N | N | N | worktree | PR review | SSH | N | via CLIs | Y |
| Traycer (1.2k, MIT) | BYOA Claude/Codex/Cursor/OpenCode | Y | manual | N | P (agent-to-agent loops) | N | N | ? | ? | team boards | N | ? | ? |
| Agent Teams AI (2.0k, AGPL) | 9 runtimes | Y | LLM lead / manual | N | P (roles, peer review) | Y (token analytics, budgets) | P budgets | ? | Y approve tool actions | N | "broader project work" | ? | Y |
| Omnigent (9.1k, Apache) | Claude/Codex/Cursor/OpenCode/Hermes/Pi/Kiro; native CLI or SDK | Y (official CLIs) | manual / agent | N | P (mix harnesses in one session; tech-lead YAML agent) | P (policies, cost caps) | N | worktree; bwrap/seatbelt; cloud sandboxes | Y policies | Y any device | N | gateway mode | P degraded |
| OpenHands Agent Canvas (84.7k, MIT) | OpenHands + ACP (Claude, Codex, Gemini) | Y (reads CLI logins) | manual per conversation | N | N | P (conversations) | N | Docker/VM/K8s backends | Y | Y | automations (Slack/GH) | BYO LLM | ? (web app) |
| Bernstein (944, Apache) | 40+ CLI adapters, subprocess | Y | static (retry→different model) | N | P (decompose→spawn→verify→merge; artifact tasks) | **Y** journal + signed receipts + bench | N | worktree; sandbox backends | merge gates | web dashboard | P artifact tasks | via adapters | ? |
| Claudexor (418, MIT) | Codex, Claude, Cursor, OpenCode, Antigravity, raw API | Y (credential profiles) | manual; best-of-N races | N | P (race + cross-family review + arbitration) | Y typed cost/quota facts | **Y** live windows + rotate policy (same vendor) | isolated candidates | Y gates | N | N | raw API adapters | P (partial parity) |
| zeroshot (1.7k, MIT) | Claude/Codex/Gemini/OpenCode CLIs | Y | static classification → junior/senior | N | **Y** conductor→executor→independent verifier | Y SQLite | N | worktree/Docker | verifier | N | N | ? | N (deferred) |
| h5i (538, Apache) | Claude, Codex in sandboxes | Y | tournament per task | N | Y (peers + neutral verifier) | Y git refs | N | OS/Podman/microVM | verifier merges | runner over SSH | N | ? | ? |
| outsourcerer (136, PolyForm NC) | claude, codex, devin, agy CLIs | Y | **live public benchmarks × cost** | N (public, not own history) | P (panel review) | Y JSONL "Tab" (cash vs plan windows) | Y reads 5h/weekly after each call | N | ask/auto modes | N | image gen | OpenRouter lanes | P Git Bash |
| oh-my-agent (1.2k) | Claude/Codex/Cursor/OpenCode/Antigravity/Kiro/Qwen | Y | preset per role | P (skill lift eval, not routing) | P (ralph + judge) | Y events.jsonl | P per-vendor caps | ? | Y stop-hook gates | N | content/research pipelines | ? | Y installer |
| awslabs CAO (1.1k, Apache) | 12 CLIs in tmux | Y | supervisor LLM | P (outcomes→lessons→profiles) | Y flows/workflows | Y outcomes SQLite | N | tmux sessions | tool restrictions | web UI | N | ? | N (tmux) |
| Aeon (677, MIT) | 6 harnesses behind one contract | Y | manual per skill | P (Haiku scores, rewrites skills) | Y skill chains | Y scores | N | GH Actions runner | N ("no approval loops") | channels | Y research/crypto/productivity | ? | cloud |
| Symphony (26.8k, Apache) | Codex app-server | Y | N (Codex only) | N | N | P proof-of-work | N | workspace per issue | PR | tracker-driven | N | N | ? |
| Gas Town (17.7k, MIT) | Claude, Copilot, Codex, Gemini (tmux) | Y | Mayor LLM | N | Y molecules/formulas | Y Beads | N | worktree hooks | Refinery gates | N | N | ? | N (tmux) |
| Warren (326, MIT) | Pi, Claude Code | Y | manual | N | P roles | **Y** run history cost/tokens/outcomes | spend caps | bwrap/Docker/K8s | steering | HTTP API/UI | N | ? | N (Linux host) |
| Optio (1.0k, MIT) | 6 vendors on K8s | API/K8s secrets | per repo; A/B same task | N | Y ticket→PR loop | Y cost | N | pod per task | review/CI | Y | jobs (reports) | ? | N (K8s) |
| Zed (89k) | ACP: Claude, Codex, Gemini, Copilot, Cursor, OpenCode, Pi | Y (agent-owned auth) | manual per thread | N | N | N | N | N | per-tool | N | N | via agents | Y |
| Goose (53.2k, Apache) | own agent + Claude/ChatGPT/Gemini subs via ACP | Y via ACP | manual | N | recipes/subagents (roadmap: meta-orchestrator) | N | N | N | Y | N | **Y** general | Y Ollama | Y |
| Letta Code (3.1k, Apache) | own harness; ChatGPT/Copilot subs, Z.ai plan, API keys | P | `/model` manual | N (learns memory/skills, not routing) | subagents | N | N | N | permissions | Y | Y | Y Ollama/LM Studio | Y desktop |
| OpenClaw (387k) / Hermes (234k) | own agents; Codex OAuth, Claude CLI reuse | Y | manual | N (self-improving skills) | acpx flows | N | N | N | Y | **Y** messaging-first | Y | Y | Y |
| Conductor (closed) | Claude, Codex, Cursor | Y | manual | N | N | N | N | worktree | manual | N | N | N | **N** |
| Augment Intent (closed) | Auggie + Claude/Codex/OpenCode | Y (claimed) | coordinator LLM | N | **Y** coordinator→specialists→verifier | ? | ? | branch per specialist | Y | ? | N | ? | ? |
| Codex app (closed) | Codex | Y | N | N | N | N | P | worktree | review queue | N | N | N | Y |
| Antigravity 2.0 (closed) | Google-brokered models | Google plan | manual | N | subagents/teams | ? | ? | ? | ? | ? | N | N | ? |
| Warp Oz (closed) | Warp Agent, Claude Code, Codex | Warp credits | manual/auto subagents | N | Y supervisor/worker/DAG | Y | P credit caps | Docker cloud | Y | Y | N | N | client |

**Reading of the matrix.** Every column except two is covered by at least one mature open-source project. The two columns nobody fills: **"Learned routing" from the user's own ledger** (all "N"; the nearest are "P" entries that learn *instructions* or *skills*, or route on *public* benchmarks), and **cross-vendor "Quota" acting** (three projects *read* windows; Claudexor *acts* but only by rotating accounts of the same vendor). No single project fills Chain + Ledger + Quota + Windows together; zeroshot and Claudexor come closest on substance and are Linux/mac-first.

## 3. Gap analysis — what nobody does, and what the closest would have to add

### 3.1 The honest framing
"A local-first desktop cockpit that runs several subscription CLI agents in isolated worktrees with review before merge" is **not a gap**. It is the most crowded category in developer tooling in 2026: Orca (50k), Multica (47k), AionUi (32k), herdr (31k), cmux (26k), T3 Code (20k), Paseo (15k), Superset (13k), AO (10k), Omnigent (9k), Emdash (5k), plus Codex app, Conductor, Intent, Antigravity. Several ship daily and are VC-funded (Orca/Stably, Emdash YC W26, Multica, Paseo). Building another one is redundant on day one.

"A ledger of every run" is also **not a gap**: Bernstein (signed receipts), zeroshot (SQLite), Warren (cost/tokens/outcomes API), Multica (execution log), CCCC (`ledger.jsonl`), oh-my-agent (`events.jsonl`), outsourcerer (JSONL Tab with cash vs plan-window columns), Claudexor (typed facts) all have one.

"Chaining heterogeneous agents with independent verification" exists in code: zeroshot (conductor → executor → verifier that must reproduce failures), h5i (tournament + neutral verifier), Claudexor (race + cross-family review + arbitration), ralphex (Claude → Codex review → Claude), Omnigent (mix harnesses in one session), Intent (closed). It is not yet *packaged* in a Windows desktop app, but the pattern is solved.

### 3.2 What I could not find anywhere (verified absence as of 2026-08-21)
1. **A routing policy over heterogeneous harnesses that is fitted to the user's own outcome history.** Every project that "routes" does so by (a) an LLM reading prompt rules (Multica squads, AO orchestrator, Gas Town Mayor, Agent Teams lead), (b) static classification tables (zeroshot's TRIVIAL→CRITICAL rows, Kilo Auto Model's Opus-for-planning), (c) *public* live benchmarks × price (outsourcerer), or (d) quota exhaustion within one vendor (Claudexor `limit_action: rotate`). None maintains per-(task-class, repo, agent) success/rework/cost/latency statistics and uses them to choose. Searches on GitHub ("learned routing coding agents outcomes", "thompson sampling agent selection", "route task to best agent based on history", "agent selection bandit cost quality") returned nothing above trivial star counts; the academic side (RouteLLM, PILOT contextual bandits, "Learning Agent Routing From Early Experience" arXiv 2605.07180) is model-level routing trained on large offline preference sets, not a personal harness-level policy.
2. **Cross-vendor quota-pressure scheduling.** Orca, outsourcerer and claude-dashboard *display* the 5-hour/weekly windows by reading the CLIs' own bookkeeping files; Claudexor *rotates accounts inside one vendor*; nobody says "Claude's 5h window is at 85% and resets in 40 min, this task is well-specified, send it to Codex (or the local 5090 model) and record the substitution so we can see whether it cost quality." That decision needs the ledger from (1).
3. **Local open-weight models treated as a first-class *agent* candidate with the same ledger.** Local models appear as *providers* inside single harnesses (OpenCode, Goose, Pi, Crush, Letta, Kilo) and as OpenRouter/Ollama "lanes" in outsourcerer, but no cockpit measures "local Qwen-coder on this 5090 vs Codex on this task class" and learns when local is good enough. Given the brief's hardware, this is a concrete, testable sub-gap.
4. **One policy/ledger spanning coding *and* creative/knowledge tools.** The tool surfaces exist (comfyui-mcp, Blender MCP, agent-browser) and the generalist agents exist (OpenClaw, Hermes, Goose, AionUi, Eigent, DeerFlow), but none of the coding cockpits treats "render this in ComfyUI" as a routable job with outcome tracking, and none of the generalist agents offers worktree-grade isolation or a routing ledger. golutra's non-coding workflow templates are the only gesture in that direction, and they don't route.

### 3.3 How small the gap really is
The gap is a **policy layer**, perhaps a few thousand lines: ledger schema → outcome labelling → a router (start with a hand-written scoring function; a bandit only once there is data) → quota sensor → workflow templates that call the router at each step. It is not a new app category. Everything around it (PTY/ACP driving, worktrees, diff review, mobile remote, sandboxing, issue intake) is commodity and available under Apache/MIT.

Two things make the gap *fragile*:
- Any of Orca, Claudexor, Bernstein, zeroshot or outsourcerer could add it in a sprint, and Orca already records who "won" a race in the user's head (manual merge) — one schema change away from recording it on disk.
- Anthropic's paused billing change (§1a) would, if reinstated, price subscription-funded programmatic Claude at API list price, which removes most of the arbitrage the router is meant to exploit on the Claude side.

### 3.4 What the three closest projects would need to add
| Project | Already has | Would need | Effort/likelihood |
|---|---|---|---|
| **Orca** (MIT, 50k, daily releases) | any-CLI PTY, worktrees, race-N, account switcher, on-disk usage windows, CLI for scripting, mobile | record race outcome + per-task tags; router suggestion in the new-task dialog; typed multi-step workflow; approval gate beyond "merge" | Small; a funded team could ship it any week. Biggest redundancy risk to the user's project. |
| **Claudexor** (MIT, 418, solo) | typed cost/quota facts, credential profiles, best-of-N races with cross-family review + arbitration, `limit_action: rotate`, deterministic gates | cross-vendor rotation; learn from race/arbitration history; Windows parity (README says partial); desktop on Windows; non-coding jobs | Medium; the data model is already right. A fork or contribution is plausible. |
| **Bernstein** (Apache, 944, solo) | deterministic scheduler, 40 adapters, journal + lineage + signed receipts, bench with pass^k, "retry → different model", artifact-contract tasks for non-code deliverables | a statistical (non-LLM, fits its philosophy) routing policy fed by its own journal; quota sensor; Windows verification; a GUI beyond the web dashboard | Medium; philosophically the best home for a deterministic learned router. |
| (runner-up) **zeroshot** (MIT, 1.7k) | conductor/executor/verifier, SQLite ledger, classification routing | replace static table with history-weighted choice; Windows ("deferred") | Medium. |

## 4. Use as components, don't compete

| Component | Why | Caveat |
|---|---|---|
| **ACP** (Apache-2.0 spec + TS/Rust/Python SDKs) + `@agentclientprotocol/claude-agent-acp` (Apache) + `gemini --acp` + Copilot/Cursor/OpenCode/Goose/Hermes/OpenClaw first-party ACP + `openclaw/acpx` (MIT) | One JSON-RPC surface for prompts, permissions, tool-call events, diffs; removes per-agent PTY scraping; OpenHands and Zed both standardised on it | Codex ACP adapter repo archived 2026-07-22 — use `codex app-server` directly; ACP 1.2 has no standard subagent transcript (claude-agent-acp uses `_meta`) |
| **`codex app-server`** JSON-RPC (Apache, part of openai/codex) | Official protocol behind the Codex app/VS Code; schema generation built in; ChatGPT-plan OAuth is the sanctioned login | Version skew breaks handshakes (T3 Code docs); pin Codex versions |
| **Claude Agent SDK / `claude -p --output-format stream-json`** | Official; currently draws on the Max subscription (§1a) | Billing may be re-metered with notice; never lift the OAuth token into your own HTTP client |
| **Usage files** `~/.claude`, `~/.codex`, `~/.gemini` (approach used by Orca, outsourcerer, ccusage, claude-dashboard) | Quota sensor without any vendor call; reads the user's own files | Freshness = agent's last write; formats are undocumented and change |
| **herdr** (Apache, Rust, Windows installer) or node-pty | Owns interactive terminals that survive restarts; socket API; status working/blocked/idle | Only if interactive PTY sessions are needed at all — ACP/headless may suffice |
| **Bernstein** (Apache) run engine or its receipt/lineage design | Solves "ledger you can verify" better than anything else found | Solo-maintained beta; pin versions |
| **Beads** (MIT) | Git-backed dependency-aware work graph if task DAGs get large | Requires Dolt; YAGNI until needed |
| **OpenCode / Goose / Pi / Letta Code** as the *local-model worker* | Mature agent loops with Ollama/LM Studio/vLLM/llama.cpp providers; OpenCode and Goose speak ACP | Don't write another agent loop for the 5090 |
| **comfyui-mcp** (MIT), Blender MCP, **vercel-labs/agent-browser** (40.8k) | Creative/browser tool surfaces any ACP/MCP agent can already use | Attach as MCP servers to whichever agent is routed; no cockpit code needed |
| **microsoft/apm** (MIT) | Syncs skills across `.claude/.cursor/.codex/.opencode/.github/.agents` | Solves "skills in silos" without inventing a format |
| **Headroom** (Apache) | Transparent context compression wrapper for any CLI agent | Optional cost lever |
| Avoid embedding: Claude Squad (AGPL), Agent Teams AI (AGPL), Superset (Elastic), CodePilot (BSL), outsourcerer (PolyForm NC), Loki Mode (BUSL), Multica/Paseo (custom licences — read before use) | | |

## 5. What I'd be worried about

1. **Redundancy at the app layer is near-certain.** Orca, Multica, AO, T3 Code, Paseo, Emdash and the vendor apps already deliver the "agentic GUI" and ship daily with teams. If the project's visible surface is a desktop window with sessions and diffs, it will be compared to those and lose. The only defensible piece is the policy/ledger layer, which is invisible and hard to demo.
2. **The economic premise is being dismantled by vendors.** Anthropic tried on 2026-05-14 to meter programmatic subscription use at API list price and only *paused* it; OpenAI bundles Codex into ChatGPT plans today but controls rate limits unilaterally; Google brokers Claude inside Antigravity rather than letting you bring your own. A router whose value is "spend the cheapest quota" is exposed to a single policy email. The ToS line that survives is: one user, one machine, official clients — the moment the cockpit is shared or hosted it crosses Anthropic's "on behalf of their users" prohibition.
3. **A single user doesn't generate enough outcomes to learn from.** Tens of tasks per week, split across task classes and agents, gives sparse, noisy, non-stationary data (models change monthly). Outcome labels are ambiguous (merged? no rework for a week? user satisfaction?). Published routers (RouteLLM, PILOT) train on large preference corpora. There is a real risk the learned policy never beats the five-line heuristic that zeroshot and outsourcerer already encode, and the ledger becomes a dashboard nobody reads. Mitigation: design the router as "explainable scoring with priors, updated by evidence," and measure it against the heuristic from day one.
4. **Windows is the hard platform and most of the ecosystem is mac/Linux-first.** tmux, bwrap, seatbelt, Docker-sibling sandboxes dominate; Omnigent and Claudexor document degraded Windows modes; zeroshot defers Windows; AoE refuses it; Conductor/Superset/cmux are mac-only. "Isolated workspaces" on Windows means git worktrees plus either Job Objects (no FS/network isolation), WSL2, Docker Desktop or Windows Sandbox — each with friction. Budget for this.
5. **Integration churn.** T3 Code documents Codex app-server handshake breakage across versions; codex-acp was archived; claude-agent-acp issue #337 shows auth-path confusion (API key vs subscription) that silently billed the wrong account; OpenCode had to rip out Claude login under legal pressure. Expect to maintain N adapters forever.
6. **Orchestration overhead can exceed the gain.** Overstory's own STEELMAN.md (archived by its author) says compounding error rates, cost amplification and merge conflicts are "the normal case, not edge cases." With frontier models reportedly within a few points of each other on coding benchmarks (secondary sources), the marginal value of choosing *which* agent may be smaller than the cost of the machinery that chooses.
7. **Scope creep to Blender/ComfyUI/browser.** Those are already reachable from every agent via MCP. Unless the ledger/routing demonstrably improves creative jobs, extending there adds surface without differentiation.
8. **Star counts are a weak maturity signal in this category.** Several 20k–50k-star projects are under a year old, solo-maintained, or have custom licences; Vibe Kanban (27.9k) was sunset in April 2026 and Roo Code (24k) archived in May 2026. Pick dependencies by licence and API stability, not stars.

## 6. What I could not reach / did not verify

- help.openai.com article 11369540 ("Using Codex with your ChatGPT plan") returned HTTP 403 — OpenAI's third-party-client stance is taken from OpenClaw's docs and Letta's provider table, not from OpenAI's page.
- openai.com Symphony announcement returned 403 — used the GitHub README and secondary press.
- The reported 2026-04-04 Anthropic "enforcement" date comes from GIGAZINE/dev.to only; no primary Anthropic post found.
- Orca's "race three agents" recipe page and account-switcher internals were not fetched; the usage-tracking page was.
- Paseo's LICENSE is a mixed "portions licensed as follows" file; I read only the header. Multica, Codeg, OpenClaw, Crush licences show NOASSERTION on GitHub and were not read.
- Claudexor's "learns from history" status is inferred from README greps (no learning claim found), not from source. Same for zeroshot and h5i — README-level only.
- Antigravity's third-party model list (Claude Sonnet/Opus 4.6, GPT-OSS) and Windows support are from secondary sources; the Google blog did not state them.
- Cursor, Devin, Codex-app and Amp facts are from secondary/vendor sources; no primary docs fetched.
- Did not run any of the tools; all "Windows: Y" cells mean an installer or explicit statement exists, not that I tested it.
- Star counts: GitHub API on 2026-08-21 where listed; a few (Traycer, Aeon, etc. in §1b) match the awesome-list within rounding.
- Stopped at saturation: the last three search rounds (awesome-list, GitHub code search, web) returned only projects already in the table.

## 7. Sources (fetched/observed 2026-08-21 unless noted)

Primary / official
- https://code.claude.com/docs/en/legal-and-compliance — Anthropic auth & credential policy
- https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan — Agent SDK credit paused 2026-06-15
- https://zed.dev/blog/anthropic-subscription-changes — Zed's write-up (2026-05-14, updated 06-16)
- https://github.com/zed-industries/claude-agent-acp/issues/337 — "Claude ToS changes" thread (2026-02-20 → 05-16)
- https://github.com/openclaw/openclaw/blob/main/docs/concepts/oauth.md — OpenClaw OAuth doc (Codex OAuth sanctioned; Claude CLI reuse "allowed again")
- https://zed.dev/docs/ai/external-agents — Zed external agents
- https://agentclientprotocol.com/get-started/agents — ACP registry
- https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents — OpenHands ACP agents
- https://www.openhands.dev/blog/introducing-agent-canvas (2026-06-16); https://www.openhands.dev/blog/use-any-coding-agent-in-openhands-with-acp (2026-06-18)
- https://antigravity.google/blog/google-io-2026 (2026-05-19)
- https://www.warp.dev/blog/multi-harness-cloud-agent-orchestration (2026-05-19)
- https://docs.letta.com/letta-code/providers
- https://www.onorca.dev/docs/agents/usage-tracking ; https://www.onorca.dev/docs/model/worktrees
- https://multica.ai/docs/squads
- https://conductor.build
- https://docs.factory.ai/cli/byok/overview
- GitHub repos (READMEs + API metadata): pingdotgg/t3code, OpenHands/OpenHands, anomalyco/opencode, letta-ai/letta-code, BloopAI/vibe-kanban, smtg-ai/claude-squad, kbwo/ccmanager, cline/cline, cline/kanban, Kilo-Org/kilocode, RooCodeInc/Roo-Code, zed-industries/zed, aaif-goose/goose, charmbracelet/crush, openai/codex, openai/symphony, anthropics/claude-code, google-gemini/gemini-cli, github/copilot-cli, agentclientprotocol/agent-client-protocol, agentclientprotocol/claude-agent-acp, zed-industries/codex-acp, generalaction/emdash, nimbalyst/nimbalyst, Untrivial-ai/agent-orchestrator, omnigent-ai/omnigent, golutra/golutra, agent-of-empires/agent-of-empires, stellarlinkco/myclaude, sipyourdrink-ltd/bernstein, jayminwest/overstory, jayminwest/warren, first-fluke/oh-my-agent, gastownhall/gascity, gastownhall/gastown, gastownhall/beads, awslabs/cli-agent-orchestrator (+ docs/self-learning.md), openclaw/acpx, openclaw/openclaw, op7418/CodePilot, zhukunpenglinyutong/desktop-cc-gui, xintaofei/codeg, stagewise-io/stagewise, moazbuilds/CodeMachine-CLI, ChesterRa/cccc, jonwiggins/optio, snarktank/ralph, umputun/ralphex, AnandChowdhary/continuous-claude, bradAGI/awesome-cli-coding-agents, Yeachan-Heo/oh-my-claudecode, HKUDS/DeepCode, zhnt/loushang, stablyai/orca, multica-ai/multica, iOfficeAI/AionUi, herdrdev/herdr, manaflow-ai/cmux, getpaseo/paseo, superset-sh/superset, 777genius/agent-teams-ai, aannoo/hcom, griffinwork40/agent-afk, eigent-ai/eigent, traycerai/traycer, the-open-engine/zeroshot, h5i-dev/h5i, razzant/claudexor, alexgreensh/outsourcerer, aeonfun/aeon, bytedance/deer-flow, ruvnet/ruflo, kirodotdev/KiroCrew, musistudio/claude-code-router, router-for-me/CLIProxyAPI, headroomlabs-ai/headroom, ccusage/ccusage, uppinote20/claude-dashboard, NousResearch/hermes-agent, earendil-works/pi, artokun/comfyui-mcp, microsoft/apm, Aider-AI/aider, stravu/crystal, batrachianai/toad, coder/xum, Dimillian/CodexMonitor, K9i-0/ccpocket, Xuanwo/acp-claude-code, plasma-ai/fractal, agentlas-ai/Agentlas-OS, asklokesh/loki-mode, looptroop-ai/LoopTroop, ikamensh/kodo, dmae97/omk, AgentsMesh/AgentsMesh, walkinglabs/awesome-harness-engineering

Independent press
- https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access/
- https://www.infoq.com/news/2026/02/opanai-codex-app-server/
- https://www.helpnetsecurity.com/2026/04/28/openai-symphony-codex-orchestration-linear/
- https://blogs.nvidia.com/blog/rtx-ai-garage-hermes-agent-dgx-spark/

Vendor / interested (claims, not evidence)
- https://www.augmentcode.com/tools/intent-vs-claude-code ; https://openorchestrators.org/news/augment-code-intent-launch/
- https://blog.kilo.ai/p/auto-model-picks-the-right-ai-model
- https://www.warp.dev/newsroom/2026/2/10/warp-launches-oz-the-orchestration-platform-for-cloud-coding-agents
- https://www.letta.com/blog/letta-code/
- https://nimbalyst.com/blog/vibe-kanban-after-bloop-whats-next/ ; https://www.vibekanban.com/blog/shutdown (2026-04-10)
- https://kilo.ai/compare/roo-code-shutdown-roomote

Secondary / unvetted (used only for dates of closed products)
- https://gigazine.net/gsc_news/en/20260220-anthropic-third-party-block/ ; https://dev.to/mcrolly/anthropic-kills-claude-subscription-access-for-third-party-tools-like-openclaw-what-it-means-for-3ipc
- https://explainx.ai/blog/openclaw-chatgpt-plus-pro-openai-anthropic-subscription-2026
- https://codersera.com/blog/anthropic-june-2026-billing-change-claude-code/
- https://www.marktechpost.com/2026/05/19/google-launches-antigravity-2-0-at-i-o-2026-... ; https://cybernews.com/ai-news/openai-launches-codex-desktop-app-to-manage-multiple-ai-agents/
- https://www.digitalapplied.com/blog/windsurf-becomes-devin-desktop-ide-migration-2026 ; https://liranbaba.dev/blog/cursor-3-parallel-agents/
- https://t3codedocs.com/docs/architecture/ ; https://codex.danielvaughan.com/2026/04/15/codex-app-server-complete-guide/
- https://pakodas.substack.com/p/llm-routers ; arXiv 2605.07180 "Learning Agent Routing From Early Experience" (abstract only)
