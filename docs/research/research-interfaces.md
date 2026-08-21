# Programmatic control surfaces of subscription-backed AI agent CLIs (Windows 11, local-first)

Research date: 2026-08-21. Method: primary sources (official docs, repos, changelogs, ToS pages) fetched live; access date noted per URL. Claude Code / Claude Agent SDK deliberately excluded (covered elsewhere).
Local facts already verified on this machine (not re-verified here): Codex CLI 0.146.1 and Claude Code 2.1.223 native on Windows; `codex app-server` JSON-RPC surface; `codex exec --json` JSONL; Antigravity desktop installed; no gemini/copilot/opencode/ollama on PATH; Docker Desktop + WSL2; RTX 5090 24 GB.

Status legend used in every table: **Confirmed** = read in a primary source (doc/repo/ToS) on the access date. **Unverified** = reported only by secondary/blog sources or inferred. **Prohibited** = explicitly disallowed by the provider's terms/docs.

## Table of contents
1. Codex CLI / app-server
2. Gemini CLI
3. Antigravity
4. GitHub Copilot CLI
5. OpenCode
6. Letta (letta-code + letta-agent-sdk)
7. Local inference on Windows (Ollama / llama.cpp / LM Studio / vLLM) + model picks for RTX 5090 24 GB
8. ACP (Agent Client Protocol)
9. Concurrency isolation on Windows (worktrees, Windows Sandbox, WSL2, Docker, Codex windowsSandbox)
10. Cross-agent comparison
11. Ranked integration path per agent
12. What I could not reach

---
## 1. Codex CLI / app-server (OpenAI, ChatGPT Pro)

Docs moved: every `developers.openai.com/codex/*` URL now 308-redirects to `learn.chatgpt.com/docs/*` (observed 2026-08-21).

| Item | Status | Evidence |
|---|---|---|
| `codex exec --json` JSONL with `thread.started`, `turn.started`, `item.started/completed`, `turn.completed` (+usage), `error` | Confirmed | learn.chatgpt.com/docs/non-interactive-mode (2026-08-21) + local dump |
| `codex exec resume <SESSION_ID>` / `resume --last` | Confirmed | same |
| `codex app-server` stdio JSON-RPC: `thread/start|resume|fork`, `turn/start|steer|interrupt`, approval server-requests, `model/list`, `review/start` | Confirmed | learn.chatgpt.com/docs/app-server (2026-08-21) + local dump |
| `account/rateLimits/read`, `account/usage/read` | Confirmed locally (not on the docs page I fetched) | local dump |
| WebSocket transport `--listen ws://...` | Confirmed, but "experimental and unsupported" | app-server docs |
| SDK (`@openai/codex-sdk` TS, `openai-codex` PyPI) spawns bundled CLI | Confirmed | learn.chatgpt.com/docs/codex-sdk |
| ChatGPT-plan auth usable from SDK / app-server / CLI | Confirmed | learn.chatgpt.com/docs/pricing: "SDK, App Server, and CLI usage without an API key draws from your ChatGPT plan limits" |
| ChatGPT-plan token used by a *non-Codex* client (OpenCode ChatGPT login, OpenClaw-style token proxies) | Unverified / grey | CI/CD-auth page scopes guidance to "Codex-managed ChatGPT auth" and says it "does not apply to API keys, external-token integrations, or third-party OAuth clients"; openai.com/policies/* returned HTTP 403 to me |
| Native Windows (no WSL), elevated/unelevated sandbox | Confirmed | learn.chatgpt.com/docs/windows/windows-sandbox |
| Hooks (`PreToolUse`, `PermissionRequest`, `PostToolUse`, `SessionStart`, `Stop`, `SubagentStart/Stop`, ...) | Confirmed, behind `[features].hooks = true` | learn.chatgpt.com/docs/hooks |
| Multi-agent (`spawn_agent`, `agents.max_concurrent_threads_per_session`) | Confirmed, feature-flagged `features.multi_agent` | config-reference |
| Local/OSS models via `--oss` | Unverified this session (local-models page 404; models page: "any model with Chat Completions or Responses API support" via `model_providers`) | learn.chatgpt.com/docs/models |

### 1.1 Headless invocation
```powershell
# one-shot, machine readable, writes confined to workspace, no approval prompts
codex exec --json --sandbox workspace-write --ask-for-approval never -C D:\repo --skip-git-repo-check -m gpt-5.6-terra "task"
codex exec --json --output-schema .\schema.json -o last.txt "task"   # structured final answer + last message to file
codex exec - < prompt.txt                                             # prompt from stdin
codex exec resume <SESSION_ID> "next task"                            # resume by id
codex exec --ephemeral ...                                            # don't persist rollout
```
JSONL events (one object/line): `thread.started{thread_id}`, `turn.started`, `item.started`/`item.completed` with item types `agent_message | reasoning | command_execution | file_change | mcp_tool_call | web_search | plan`, `turn.completed{usage:{input_tokens,cached_input_tokens,output_tokens}}`, `error`. Approvals cannot be answered in `exec` mode: choose `--ask-for-approval never` + sandbox, or use app-server.

### 1.2 app-server (the real orchestration surface)
- Start: `codex app-server` (stdio, NDJSON, JSON-RPC 2.0 without the `jsonrpc` header). `--listen ws://127.0.0.1:PORT` experimental; `--ws-auth capability-token --ws-token-file ...`.
- Handshake: `initialize{clientInfo, capabilities{experimentalApi, optOutNotificationMethods}}` then `initialized`.
- Threads: `thread/start{model,cwd,approvalPolicy,sandbox,permissions,dynamicTools}`, `thread/resume{threadId}`, `thread/fork{threadId,lastTurnId?|ephemeral}`, `thread/list`, `thread/read`, `thread/archive|delete`, `thread/compact/start`, `thread/shellCommand`, `thread/inject_items`.
- Turns: `turn/start{threadId,input:[{type:text|image|localImage}],model?,effort?,sandboxPolicy?,approvalPolicy?,outputSchema?}`; `turn/steer{expectedTurnId,input}`; `turn/interrupt` -> `turn/completed{status:"interrupted"}`.
- Streaming notifications: `item/agentMessage/delta`, `item/reasoning/summaryTextDelta`, `item/commandExecution/outputDelta`, `turn/diff/updated`, `turn/plan/updated`, `thread/tokenUsage/updated`, `turn/completed{status: completed|interrupted|failed, error?}`, `model/rerouted`, `thread/status/changed`.
- Approval brokering (server->client requests the orchestrator must answer): `item/commandExecution/requestApproval` -> `accept | acceptForSession | decline | cancel | {acceptWithExecpolicyAmendment}`; `item/fileChange/requestApproval`; `item/permissions/requestApproval` (reply with granted subset, `scope:"session"`); `mcpServer/elicitation/request`; `tool/requestUserInput`. `serverRequest/resolved` confirms. Approvals are therefore fully programmable.
- Models: `model/list` -> `{id, displayName, defaultReasoningEffort, supportedReasoningEfforts, inputModalities, isDefault}`.
- Quota: `account/rateLimits/read`, `account/usage/read` (verified locally); `thread/tokenUsage/updated` per thread.
- Review: `review/start{target:{type:uncommittedChanges|baseBranch|commit|custom}, delivery: inline|detached}`.
- Windows sandbox: `windowsSandbox/setupStart{mode:"elevated"|"unelevated"}` -> `windowsSandbox/setupCompleted`.
- Back-pressure: JSON-RPC error `-32001 "Server overloaded; retry later"`. Idle threads unload after 30 min (`thread/closed`).
- Schema: `codex app-server generate-ts --out DIR` / `generate-json-schema --out DIR` -- pinned to the installed version; regenerate on every upgrade.
- Concurrency: no documented hard cap on threads per process; `agents.max_concurrent_threads_per_session` caps *subagents*. Practical cap is the ChatGPT-plan 5-hour window.

### 1.3 Session semantics
Resume by id (exec + app-server), fork (app-server only), interrupt (app-server `turn/interrupt`; in exec you kill the process), steer mid-turn (app-server only). Rollouts persist under `$CODEX_HOME/sessions` unless `--ephemeral`.

### 1.4 Permission model
`approval_policy = untrusted | on-request | never` (+ granular table: `sandbox_approval`, `rules`, `mcp_elicitations`, `request_permissions`, `skill_approval`); `sandbox_mode = read-only | workspace-write | danger-full-access`; `approvals_reviewer = user | auto_review` (a reviewer subagent can auto-answer approvals). `--full-auto` is now a deprecated alias for `--sandbox workspace-write`. Execpolicy rule files (`--ignore-rules` to bypass) give per-command-prefix allow/deny.

### 1.5 Auth + ToS
- `codex login` (browser), `codex login --device-auth` (headless, beta, must be enabled in ChatGPT security settings), `codex login --with-api-key` (stdin). Store: `~/.codex/auth.json` or OS keyring (`cli_auth_credentials_store = file|keyring|auto`).
- Plan limits: local + cloud share a 5-hour window; weekly limits "may apply"; Pro 5x / Pro 20x multiples of Plus; credits after that. API-key auth bills separately and does not consume plan limits.
- CI/CD page: seed `auth.json` once, let Codex refresh (~every 8 days), one `auth.json` per runner/serialized stream, never share across concurrent jobs. Explicitly scoped to `auth_mode: "chatgpt"` inside Codex; "does not apply to API keys, external-token integrations, or third-party OAuth clients". Reading the ChatGPT token out of `auth.json` and calling the backend from your own client is outside the documented envelope (grey, not sanctioned). Driving the *official* binary (`codex exec`, `codex app-server`, SDK) under your account is inside it.
- Secondary reports (OpenAI community forum threads, blogs -- unvetted) of account suspensions tied to third-party-harness use exist; I could not confirm a causal policy clause because openai.com/policies/terms-of-use and row-terms-of-use both returned HTTP 403.

### 1.6 Extensibility hooks for an orchestrator
`-c key=value` overrides, `--profile`, `model_instructions_file`, `developer_instructions`, AGENTS.md, `mcp_servers.<id>` (stdio/HTTP, OAuth), `skills/list` + `skills/extraRoots/set`, `hooks.json`, `notify` command, `sandbox_workspace_write.writable_roots`, `dynamicTools` on `thread/start` (experimental: client-implemented tools answered via `item/tool/call`).

Sources (accessed 2026-08-21): https://learn.chatgpt.com/docs/non-interactive-mode ; https://learn.chatgpt.com/docs/app-server ; https://learn.chatgpt.com/docs/codex-sdk ; https://learn.chatgpt.com/docs/auth ; https://learn.chatgpt.com/docs/auth/ci-cd-auth ; https://learn.chatgpt.com/docs/pricing ; https://learn.chatgpt.com/docs/config-file/config-reference ; https://learn.chatgpt.com/docs/windows/windows-sandbox ; https://learn.chatgpt.com/docs/hooks ; https://learn.chatgpt.com/docs/models ; https://raw.githubusercontent.com/openai/codex/main/codex-rs/app-server/README.md

## 2. Gemini CLI (Google AI Pro)

> **CRITICAL (verified 2026-08-21):** Google shut off *Login with Google* for Gemini CLI on **2026-06-18** for the free-individual, **Google AI Pro** and Google AI Ultra tiers. Google's deprecation page: "you can no longer use the **Login with Google** option to access the IDE extensions or Gemini CLI"; only Gemini Code Assist Standard/Enterprise licences, API keys and Vertex AI still work (developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals; gemini-cli Discussion #28017, 2026-06-18). The Gemini CLI quota page I fetched still lists Google AI Pro 1,500 req/day -- that page is stale. **For a Google AI Pro subscriber the subscription-backed terminal agent is now Antigravity CLI (`agy`), section 3.** Gemini CLI remains useful only as an API-key (pay-per-token) or Vertex worker. Everything below about flags/ACP/hooks still applies to Gemini CLI under those auth modes.

| Item | Status | Evidence |
|---|---|---|
| Headless `-p` + `--output-format text|json|stream-json` | Confirmed | geminicli.com/docs/cli/headless/ and /docs/reference/configuration/ (2026-08-21) |
| stream-json event kinds `init, message, tool_use, tool_result, error, result` | Confirmed (kinds); exact field names Unverified (docs page lists kinds only; repo raw docs path 404'd) | same |
| Exit codes 0 / 1 / 42 (input error) / 53 (turn limit) | Confirmed | headless docs |
| `--resume latest|<index>|<uuid>`, `--list-sessions`, `--delete-session` | Confirmed | geminicli.com/docs/cli/session-management/ |
| Fork / steer / interrupt a running headless turn | Not available (no flag; kill process). `session/cancel` only via ACP | configuration reference; ACP schema |
| `--approval-mode default|auto_edit|plan|yolo`, `--yolo`, `--allowed-tools`, `--allowed-mcp-server-names` | Confirmed | configuration reference |
| Programmatic approval brokering | Only via ACP (`session/request_permission`) or hooks; not in `-p` mode | ACP docs; hooks docs |
| Native ACP: `gemini --acp` | Confirmed ("Starts the agent in Agent Communication Protocol (ACP) mode") | docs/reference/configuration.md |
| SDK `@google/gemini-cli-sdk` (`GeminiCliAgent`, `sendStream()`) | Confirmed exists; maturity/auth behaviour Unverified (npm page 403; README minimal) | packages/sdk/README.md |
| Hooks (`SessionStart/End`, `BeforeAgent/AfterAgent`, `BeforeModel/AfterModel`, `BeforeToolSelection`, `BeforeTool/AfterTool`, `PreCompress`, `Notification`) in settings.json | Confirmed | geminicli.com/docs/hooks/ |
| Windows 11 24H2+ native, PowerShell, Node 20+, `npm i -g @google/gemini-cli` | Confirmed | geminicli.com/docs/get-started/installation/ |
| Quota: Google AI Pro 1,500 req/day, Ultra 2,000, free 1,000 (+ per-minute caps); `/stats model` shows usage | Confirmed | geminicli.com/docs/resources/quota-and-pricing/ |
| Programmatic quota read from a script | Unverified (no documented flag/endpoint; `/stats` is a slash command; `stats` object in json output gives per-run tokens only) | headless docs |
| Using the OAuth token outside the CLI | **Prohibited**: "Directly accessing the services powering Gemini CLI using third-party software ... is a violation of applicable terms and policies" | geminicli.com/docs/resources/tos-privacy/ |
| Gemini Code Assist *consumer* accounts deprecated 2026-06-18, users directed to Antigravity | Confirmed (privacy-notice page now a deprecation notice) -- impact on Gemini CLI "Login with Google" quotas Unverified | developers.google.com/gemini-code-assist/resources/privacy-notice-gemini-code-assist-individuals (page dated 2026-06-23) |

### 2.1 Headless invocation
```powershell
gemini -p "task" --output-format stream-json --approval-mode yolo -m gemini-2.5-pro --include-directories ..\other-repo
gemini -p "task" --output-format json            # {response, stats{...tokens/latency}, error?}
gemini -p "follow-up" --resume <uuid>            # resume by id (sessions are per-project, ~/.gemini/tmp/<project_hash>/chats/)
gemini --list-sessions ; gemini --delete-session <idx|id>
echo "task" | gemini                              # non-TTY stdin also triggers headless
```
`json`: single object `{response: string, stats: object, error?: object}`. `stream-json`: NDJSON, event `type` in `init | message | tool_use | tool_result | error | result`; `init` carries session id + model, `result` carries aggregated stats with per-model token breakdown. `--output-format` is "for non-interactive mode" only.
Limits: `--include-directories` max 5; `model.maxSessionTurns` setting; retention `general.sessionRetention{enabled,maxAge,maxCount,minRetention}`.

### 2.2 Permission model
`--approval-mode default` (prompt; in headless an unapproved tool is simply not run), `auto_edit` (edits auto-approved), `plan` (read-only), `yolo` (everything). Fine-grain: `--allowed-tools`, `tools.allowed`, `coreTools/excludeTools`, `--allowed-mcp-server-names`. `security.folderTrust` gates untrusted folders. Sandbox (`-s` / `tools.sandbox`) needs Docker/Podman on Windows (legacy full-process sandbox).

### 2.3 Auth + ToS
- Methods: Login with Google (OAuth, cached locally; `security.auth.selectedType` / `enforcedType`), `GEMINI_API_KEY`, Vertex AI (ADC / SA JSON / `GOOGLE_API_KEY`). Headless with OAuth works only after one interactive login on that machine; docs' "headless" guidance assumes API key or Vertex.
- Terms per auth type (tos-privacy page): Login-with-Google individuals -> Google ToS + Gemini Code Assist individuals privacy notice; Standard/Enterprise -> GCP ToS; API key -> Gemini API ToS (unpaid/paid); Vertex -> GCP service terms.
- The tos-privacy page carries an explicit prohibition on third-party software hitting the backing services directly. Wrapping the official `gemini` binary is not that; pulling `oauth_creds.json` into your own HTTP client is.
- Quotas (Google AI Pro personal): 1,500 model requests/day, per-minute limits, model fallback/degradation under load. Google AI Pro entitlements are consumed by the CLI; the API-key path bills separately (250/day free, Flash only).

### 2.4 ACP + SDK
- `gemini --acp` is the native ACP server (stdio JSON-RPC). Zed launches it this way. Over ACP you get `session/new|load|resume|prompt|cancel`, `session/request_permission` (so approvals ARE brokerable), `session/update` streaming, `usage_update` (if the agent emits it -- Unverified for Gemini), config options (mode/model) if advertised.
- `@google/gemini-cli-sdk`: Node library exposing `GeminiCliAgent` with `sendStream()` + AbortController. Thin README; treat as preview. `@google/gemini-cli-core` is the internal engine (ToolRegistry, MessageBus for confirmations) and is not a stability contract.

### 2.5 Extensibility
GEMINI.md (`context.fileName`), `--include-directories` / `/directory add`, `mcpServers.<name>` (command/url/httpUrl), extensions (`-e`), hooks (block/rewrite tool args, add context, `BeforeToolSelection` filters tools), `experimental.enableAgents` subagents, `--checkpointing`.

Sources (2026-08-21): https://geminicli.com/docs/cli/headless/ ; https://geminicli.com/docs/reference/configuration/ ; https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md ; https://geminicli.com/docs/cli/session-management/ ; https://geminicli.com/docs/get-started/authentication/ ; https://geminicli.com/docs/get-started/installation/ ; https://geminicli.com/docs/resources/quota-and-pricing/ ; https://geminicli.com/docs/resources/tos-privacy/ ; https://geminicli.com/docs/hooks/ ; https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/sdk/README.md ; https://developers.google.com/gemini-code-assist/resources/privacy-notice-gemini-code-assist-individuals ; https://zed.dev/acp/agent/gemini-cli

## 3. Antigravity (Google AI Pro): `agy` CLI, SDK, Managed Agents

Antigravity 2.0 (announced I/O, 2026-05-19) = desktop IDE + CLI `agy` (v1.1.14 per docs getting-started) + Python SDK `google-antigravity` (v0.1.12) + Managed Agents (Gemini API) + enterprise tier. The CLI is the successor to Gemini CLI for consumer/Pro/Ultra accounts.

| Item | Status | Evidence |
|---|---|---|
| Headless `agy -p "..." --output-format text|json|stream-json` | Confirmed | antigravity.google/docs/cli/headless/ (2026-08-21) |
| json envelope: `conversation_id, status (SUCCESS|ERROR|CANCELED|INTERRUPTED|INVALID|WAITING|RUNNING), response, error?, duration_seconds, num_turns, usage{input_tokens,output_tokens,thinking_tokens,cache_read_tokens,total_tokens}, structured_output?` | Confirmed | same |
| stream-json NDJSON events: `init` (tools, permission mode), `step_update` (text deltas, `tool_info`), `result` (same envelope as json) | Confirmed | same |
| `--json-schema <schema|file|primitive>` structured output | Confirmed | same |
| Resume: `--continue` (latest) / `--conversation <id>`; `/fork` exists interactively; no headless fork flag documented | Confirmed / fork Unverified headless | headless docs; docs/cli/using |
| Interrupt: no flag (kill process; `--print-timeout 15m`, default 5 min) | Confirmed | headless docs |
| Permissions: settings-file rules `~/.gemini/antigravity-cli/settings.json` `permissions.allow/deny` with `command(git)`, `write_file(src/)` patterns; unapproved tools are soft-denied (exit 0, notice on stderr); `--dangerously-skip-permissions` bypasses | Confirmed | headless + features docs |
| Programmatic approval brokering | Not available (no ACP, no approval callback in headless). Issue #31 "add ACP stdio JSON-RPC mode" open; community adapters only | github.com/google-antigravity/antigravity-cli/issues/31; zed discussions #57221/#58336/#59634 |
| Model: `agy models`, `--model gemini-3.5-flash-medium`, `--effort low|medium|high`, `--agent <name>`; unknown model = non-zero exit | Confirmed | headless docs |
| Auth: Google account (browser / SSH URL), creds in Windows Credential Manager; headless reuses cached creds; **or** `GEMINI_API_KEY` + `"modelProvider": "gemini"` in settings.json (API billing) | Confirmed (install docs, 2026-08-21). Note: maintainer said on 2026-06-29 (issue #78) API key "not supported currently" -- docs now document it; treat as recently added | antigravity.google/docs/cli/install/ |
| Quota: Pro/Ultra 5-hour rolling windows + weekly caps, "correlated with the amount of work done by the agent"; credits overage toggle; `/usage` shows Model Quotas; `/credits` | Confirmed; no documented programmatic quota endpoint | docs/plans/, docs/faq/, docs/cli/using |
| Windows native install: `irm https://antigravity.google/cli/install.ps1 | iex` -> `%LOCALAPPDATA%\agy\bin` | Confirmed | install docs |
| MCP (`mcp_config.json`), hooks (`hooks.json`), skills/agents/rules dirs, plugins under `~/.gemini/antigravity-cli/plugins/<name>/` | Confirmed (shape); hook event names Unverified | docs/cli/features/ |
| SDK `pip install google-antigravity`: local agentic loop, `Agent`/`Conversation`, tools + MCP, permission policy `deny|allow|ask_user|enforce`, auth = `GEMINI_API_KEY` or Vertex ADC | Confirmed -- **API-billed, not subscription** | github.com/google-antigravity/antigravity-sdk-python README; blog 2026-05-19 |
| Third-party client on Antigravity OAuth | **Prohibited**: "Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement" | antigravity.google/terms ; docs/faq/ (names Claude Code, OpenClaw, OpenCode) |
| Wrapping the official `agy` binary from your own orchestrator | Grey / Unverified: a forum question asking exactly this (2026-07/08, discuss.ai.google.dev t/178472) has no staff answer; Google's Feb-2026 ban post targets "harvest or piggyback on ... OAuth authentication to access our backend services" | gemini-cli Discussion #20632 (2026-02-27) |

### 3.1 Commands
```powershell
agy -p "task" --output-format stream-json --model gemini-3.5-flash-medium --effort high
agy -p "continue" --continue
agy -p "continue" --conversation <id>
agy -p "..." --output-format json --json-schema .\out.schema.json | jq .structured_output
agy -p "..." --dangerously-skip-permissions --print-timeout 15m
agy models
```
jq recipes from docs: text `select(.event=="step_update") | .step_update.text_delta`; usage `select(.event=="result") | .result.usage`.

### 3.2 Auth/ToS reading
- The ToS sentence forbids *third-party software accessing the Service*; the FAQ's examples are all agents that reuse the OAuth token. An orchestrator that only spawns `agy` and parses its documented stdout is architecturally identical to a CI script, which the headless docs explicitly describe ("In a non-interactive environment with no terminal (for example, CI)..."). That is the strongest available evidence it is intended use, but Google has not said so in writing for wrappers; Feb-2026 bans were automated and hit paid Ultra users, and a second flag is a permanent ban. Mitigation: keep `agy` as the only process touching Google, never copy credentials, keep request cadence human-scale, and prefer `GEMINI_API_KEY` mode for anything bursty.
- SDK and Managed Agents are API-key/Vertex billed; they do not draw on Google AI Pro.

Sources (2026-08-21): https://antigravity.google/docs/cli/headless/ ; https://antigravity.google/docs/cli/install/ ; https://antigravity.google/docs/cli/features/ ; https://antigravity.google/docs/cli/using ; https://antigravity.google/docs/plans/ ; https://antigravity.google/docs/faq/ ; https://antigravity.google/terms ; https://antigravity.google/docs/getting-started ; https://antigravity.google/blog/introducing-google-antigravity-sdk ; https://github.com/google-antigravity/antigravity-cli ; https://github.com/google-antigravity/antigravity-cli/issues/78 ; https://github.com/google-antigravity/antigravity-cli/issues/31 ; https://github.com/google-antigravity/antigravity-sdk-python ; https://github.com/google-gemini/gemini-cli/discussions/20632 ; https://discuss.ai.google.dev/t/question-about-personal-wrapper-around-official-antigravity-cli-headless-mode/178472

---

## 4. GitHub Copilot CLI

| Item | Status | Evidence |
|---|---|---|
| Headless `copilot -p "..."` (+ `-s` silent, `--no-ask-user`) | Confirmed | docs.github.com cli-programmatic-reference (2026-08-21) |
| `--output-format json` (JSONL) | **Unverified** -- not in the official programmatic or command reference I fetched, not in changelog.md through 1.0.80 (2026-08-14); feature request #52 closed unresolved; only a Medium post asserts it | issue #52; changelog.md |
| Structured events for an orchestrator | Confirmed via **SDK** (JSON-RPC to `copilot --server --stdio`): `assistant.message`, `assistant.message_delta`, `tool.execution_start/complete`, `session.idle`, `session.compaction_*`, `user.message` | github.com/github/copilot-sdk nodejs README |
| Resume: `--resume` / `-r`, `--continue`, `--session-id=<uuid>` (1.0.51) ; SDK `resumeSession(id)` | Confirmed | changelog 1.0.51/1.0.52/1.0.60 |
| Fork | Not documented | -- |
| Interrupt | SDK: abort/`session.abort` semantics not shown in README extract (Unverified); CLI: kill process | -- |
| Permissions: `--allow-all-tools`, `--allow-tool='shell(git:*),write'`, `--deny-tool`, `--allow-all-paths`, `--add-dir`, `--allow-url`, `--allow-all`/`--yolo`, `COPILOT_ALLOW_ALL` | Confirmed | programmatic reference |
| Programmatic approval brokering | Confirmed via SDK `onPermissionRequest`, `onUserInputRequest`, `onElicitationRequest`, hooks `onPreToolUse/onPostToolUse`; via ACP `session/request_permission` | SDK README; ACP server docs |
| Native ACP: `copilot --acp [--stdio|--port N] [--available-tools=.. --excluded-tools=.. --effort=low|medium|high|xhigh|max]` ; TCP mode accepts multiple clients; public preview | Confirmed | docs.github.com .../acp-server ; changelog 2026-01-28 |
| SDK: Node/Python/Go/.NET/Rust/Java, GA, semver, MIT; spawns `copilot --server --stdio`; `createSession({model, reasoningEffort, systemMessage{mode:append|customize|replace}, tools, mcpServers, hooks, streaming, workingDirectory, infiniteSessions})`, `send` / `sendAndWait` | Confirmed | copilot-sdk README |
| Model: `--model gpt-5.2 | claude-sonnet-4.6 ...`, `/model`, `COPILOT_MODEL`; SDK `onListModels`; BYOK custom providers incl. Ollama (must support tool calling + streaming) | Confirmed | about-copilot-cli; command reference |
| Windows: PowerShell >= 6 or WSL (no cmd.exe); `winget install GitHub.Copilot` or `npm i -g @github/copilot` (Node 22+); sandbox works on Dev Drive (1.0.78) | Confirmed | install docs; changelog |
| Auth: `copilot login` (`--web-flow`, `--device-code`, `--with-token` stdin); `COPILOT_GITHUB_TOKEN` > `GH_TOKEN` > `GITHUB_TOKEN` (fine-grained PAT with "Copilot Requests") | Confirmed | command reference; install docs |
| Billing: all plans usage-based since 2026-06-01: 1 AI credit = $0.01; Pro 1,500 / Pro+ 7,000 / Max 20,000 credits per month; CLI, SDK, cloud agent, third-party coding agents all consume credits; completions free | Confirmed | docs.github.com usage-based-billing-for-individuals ; github.blog |
| Quota visibility: `/usage` (interactive), `/context`, "usage dashboard" on github.com; no documented per-user REST usage endpoint (enhanced-billing API is org-scoped) | Confirmed (absence) | rest/billing/enhanced-billing |
| ToS: individuals governed by GitHub ToS Section J (AI Features, updated 2026-04-27) + AUP; Business/Enterprise by Generative AI Services Terms (March 2026). No clause found prohibiting driving the official CLI/SDK programmatically; SDK FAQ says a Copilot subscription is required unless BYOK; AUP bans "excessive automated bulk activity" | Confirmed (no prohibition found in the documents read; Section J and GenAI terms are silent on third-party clients) | ToS Section J; GenAI Services Terms PDF; AUP |
| Using Copilot *auth* from a non-GitHub client (copilot-api proxies, OpenCode's Copilot login) | Grey: not addressed in the terms I read; proxies re-implement the client, which is what the SDK/ACP exist to avoid | -- |

### 4.1 Commands
```powershell
copilot -p "task" -s --no-ask-user --allow-tool='shell(git:*),shell(npm:*),write' --model claude-sonnet-4.6 --add-dir D:\repo
copilot -p "task" --resume <id>      # or --session-id=<uuid> to pin a new id
copilot --acp --port 3000 --effort=max --available-tools="bash,view"   # ACP server
copilot --server --stdio              # what the SDK spawns
```
SDK (Node): `new CopilotClient({ useLoggedInUser:true })` -> `client.createSession({model, onPermissionRequest, hooks})` -> `session.sendAndWait({prompt})`; `session.on("assistant.message_delta", ...)`.

Sources (2026-08-21): https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli ; https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference ; https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference ; https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server ; https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli ; https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically ; https://github.com/github/copilot-sdk ; https://raw.githubusercontent.com/github/copilot-sdk/main/nodejs/README.md ; https://raw.githubusercontent.com/github/copilot-cli/main/changelog.md ; https://github.com/github/copilot-cli/issues/52 ; https://docs.github.com/en/copilot/concepts/billing/usage-based-billing-for-individuals ; https://docs.github.com/en/site-policy/github-terms/github-terms-of-service ; https://github.com/customer-terms/github-generative-ai-services-terms ; GitHub_Copilot_Product_Specific_Terms_-_2026_03_05_-_FINAL.pdf (assets.ctfassets.net) ; https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies ; https://docs.github.com/en/rest/billing/enhanced-billing

## 5. OpenCode (anomalyco/opencode)

Open-source (MIT) TUI/agent; relevant here as a *harness* that can front many providers, and as a local-model worker.

| Item | Status | Evidence |
|---|---|---|
| Headless `opencode run "..." --format json` (NDJSON) | Confirmed | opencode.ai/docs/cli/ ; packages/opencode/src/cli/cmd/run.ts (branch `dev`) |
| Event types on stdout: `step_start`, `step_finish` (tokens{input,output,reasoning,cache{read,write}} + cost), `text`, `reasoning` (with `--thinking`), `tool_use`, `error`; wrapper `{type, timestamp, sessionID, ...}` | Confirmed from source | run.ts |
| Non-interactive permissions: `--auto` / `--yolo` auto-approve ("once"); otherwise **auto-reject** every permission (never prompts on stdin) | Confirmed from source | run.ts |
| Resume `--session <id>` / `-c --continue`; fork `--session <id> --fork`; `--agent`, `--model provider/model`, `--file`, `--attach http://localhost:4096` | Confirmed | docs/cli ; run.ts |
| Server mode `opencode serve --port 4096 --hostname 127.0.0.1` with REST + SSE (`GET /global/event`), OpenAPI at `/doc`, basic auth via `OPENCODE_SERVER_PASSWORD` | Confirmed | opencode.ai/docs/server/ |
| REST: `POST /session`, `POST /session/:id/message`, `POST /session/:id/abort`, `POST /session/:id/fork`, `GET /session/:id/children`, `POST /session/:id/permissions/:permissionID`, `GET /config/providers`, `GET /agent` | Confirmed | docs/server |
| SDK `@opencode-ai/sdk` (`createOpencode()` spawns server+client; `createOpencodeClient({baseUrl})`), `session.prompt()` with JSON schema, `event.subscribe()`, `postSessionByIdPermissionsByPermissionId()` | Confirmed | opencode.ai/docs/sdk/ |
| Approval brokering | Confirmed (server/SDK permission endpoint; ACP `session/request_permission`) | docs/server; docs/acp |
| Native ACP `opencode acp` (stdio); `/undo` `/redo` unsupported over ACP | Confirmed | opencode.ai/docs/acp/ |
| Permissions config `opencode.json` `permission.{read,edit,glob,grep,bash,task,skill,lsp,question,webfetch,websearch,external_directory,doom_loop}` = allow|ask|deny, glob rules, per-agent overrides, `.env` denied by default | Confirmed | docs/permissions |
| Local providers: Ollama `http://localhost:11434/v1`, LM Studio `http://127.0.0.1:1234/v1`, llama.cpp `http://127.0.0.1:8080/v1` via `@ai-sdk/openai-compatible` | Confirmed | docs/providers |
| Subscription logins: OpenAI "ChatGPT Plus/Pro" browser login listed in docs; GitHub Copilot device-code login listed; Anthropic Pro/Max **removed in 1.3.0** ("Anthropic explicitly prohibits this") | Confirmed (docs) -- but OpenAI OAuth menu entries vanished in 1.14.49-1.15.6 (issues #27905 "closed as not planned", #28636 closed) and users hit `Token exchange failed: 403` (#14705, #16281, #21101). Current working state Unverified | docs/providers; GitHub issues |
| ToS exposure of subscription logins | OpenAI: grey (section 1.5). Google: **prohibited** (FAQ names OpenCode). GitHub: not addressed in terms read. Anthropic: prohibited (per OpenCode's own docs) | -- |
| Windows: native via `npm i -g opencode-ai`, `scoop install opencode`, `choco install opencode`; docs recommend WSL "for the best experience" | Confirmed | opencode.ai/docs/ |
| Known headless bugs (2026): `--format json` can exit before final `step_finish` (#26855), drops events in containers (#31435), never emits the user prompt (#29997) | Confirmed (open issues) | GitHub issues |

Commands:
```powershell
opencode run "task" --format json --auto --model ollama/qwen3.8-27b --agent build
opencode run "more" --session <id> --format json ; opencode run "branch" --session <id> --fork
opencode serve --port 4096            # then POST /session, SSE /global/event
opencode acp                          # ACP stdio
```
Sources (2026-08-21): https://opencode.ai/docs/cli/ ; https://opencode.ai/docs/server/ ; https://opencode.ai/docs/sdk/ ; https://opencode.ai/docs/acp/ ; https://opencode.ai/docs/permissions/ ; https://opencode.ai/docs/providers/ ; https://opencode.ai/docs/ ; https://raw.githubusercontent.com/anomalyco/opencode/dev/packages/opencode/src/cli/cmd/run.ts ; https://github.com/anomalyco/opencode/issues/27905 ; https://github.com/anomalyco/opencode/issues/28636 ; https://github.com/anomalyco/opencode/issues/26855 ; https://github.com/anomalyco/opencode/issues/31435

---

## 6. Letta (letta-code CLI + letta-agent-sdk)

Stateful-agent harness. Not subscription-backed itself: it is a *client of* provider API keys or local servers, plus optional Letta Cloud.

| Item | Status | Evidence |
|---|---|---|
| Install `npm i -g @letta-ai/letta-code` (Node 22.19+), binary `letta`; default backend **local** (no login), state in `~/.letta/lc-local-backend` (`LETTA_LOCAL_BACKEND_DIR`) | Confirmed | docs.letta.com/platform/cli ; /letta-agent/local-mode |
| Headless: `letta -p "..." --output-format text|json|stream-json`, `--input-format stream-json` (bidirectional over stdin/stdout) | Confirmed | docs.letta.com/platform/cli/headless |
| stream-json schema: `{"type":"system","subtype":"init",agent_id,conversation_id,session_id,model,tools}`; `{"type":"message","message_type":"assistant_message"|"tool_call_message"|"tool_return_message"|"usage_statistics"(prompt_tokens,completion_tokens)}`; `{"type":"control_request",request_id,request{subtype:"can_use_tool",tool_name,input}}` (answer on stdin in bidirectional mode); `{"type":"result",subtype,result,agent_id,conversation_id,usage}`; `--include-partial-messages` -> `stream_event` token deltas | Confirmed | headless docs |
| Session: `--agent <id>`, `--conversation <id>`, `--new`, `--new-agent`, `--name`, `--resume` (interactive picker); parallel sessions via `--new` | Confirmed; fork not documented | headless + reference |
| Permissions: `--permission-mode standard|acceptEdits|unrestricted` (`--yolo`), `--tools`, `--allowedTools`, `--disallowedTools`; SDK adds `strict` + `canUseTool` async callback returning allow(updatedInput)/deny(interrupt)/updatedPermissions, `recoverPendingApprovals()` | Confirmed | headless; agent-sdk/permissions |
| Model: `--model <handle>` (`anthropic/claude-...`, `ollama/...`, aliases `sonnet`, `gpt-5-codex`); `letta --backend local connect ollama|lmstudio|llama.cpp|anthropic|openai|google`; `--system letta-codex|letta-gemini|...`, `--toolset codex|gemini|default` | Confirmed | local-mode; reference |
| Subscriptions (ChatGPT/Claude Pro/Gemini) as providers | Not documented; `/connect` mentions "coding plans" (Unverified what that covers). Treat Letta as API-key/local only | platform/cli |
| SDK `@letta-ai/letta-agent-sdk`: `new LettaAgentClient({backend:"local"})` spawns App Server subprocess; `createAgent`, `createSession(agentId,{cwd})`, stream with `type`; env `LETTA_API_KEY`, `LETTA_APP_SERVER_URL/TOKEN` | Confirmed | docs.letta.com/agent-sdk, /quickstart |
| ACP adapter `npx -y @letta-ai/letta-acp` (env `LETTA_AGENT_ID`) | Confirmed | docs.letta.com/platform/acp ; github.com/letta-ai/letta-acp |
| Windows | Unverified: docs silent; changelog 0.27.11 mentions "Windows path-length hint for worktree creation" (so it runs there); desktop app ships for Windows | changelog |
| Hooks/extensibility | skills (`letta install`), `letta cron`, "mods" (renamed from local extensions, 0.27.9), app-server protocol/client path (0.27.9), memory blocks flags | Confirmed (existence) | changelog |

Commands:
```powershell
letta --backend local -p "task" --output-format stream-json --yolo --model ollama/qwen3.8-27b
letta -p --input-format stream-json --output-format stream-json      # bidirectional; answer control_request on stdin
$r = letta -p "start" --output-format json | ConvertFrom-Json ; letta -p "continue" --conversation $r.conversation_id
```
Sources (2026-08-21): https://docs.letta.com/platform/cli ; https://docs.letta.com/platform/cli/headless ; https://docs.letta.com/platform/cli/reference ; https://docs.letta.com/letta-agent/local-mode ; https://docs.letta.com/agent-sdk ; https://docs.letta.com/agent-sdk/quickstart ; https://docs.letta.com/agent-sdk/permissions ; https://docs.letta.com/letta-agent/changelog ; https://github.com/letta-ai/letta-acp

## 7. Local inference on Windows (RTX 5090, 24 GB)

| Runtime | Native Windows? | Blackwell (sm_120) | API | Concurrency | Verdict |
|---|---|---|---|---|---|
| **Ollama** | Yes (OllamaSetup.exe, no admin; tray or `ollama serve` as service) | Confirmed: RTX 5090/5080/5070/5060 listed, compute 12.0; driver >= 550 | `localhost:11434` native + OpenAI-compat `/v1/chat/completions` (tools, streaming, JSON mode), `/v1/responses` (>= 0.13.3, non-stateful), `/v1/models`, `/v1/embeddings` | `OLLAMA_NUM_PARALLEL` (default 1), `OLLAMA_MAX_LOADED_MODELS` (default 3 x GPUs), `OLLAMA_MAX_QUEUE` 512 -> 503, `OLLAMA_KEEP_ALIVE`, `OLLAMA_CONTEXT_LENGTH` (default 4096 -- raise it for agents), `OLLAMA_KV_CACHE_TYPE q8_0` + `OLLAMA_FLASH_ATTENTION=1` | Easiest; every agent in this report already has an Ollama/OpenAI-compatible provider path (Copilot BYOK, OpenCode, Letta, Codex `model_providers`) |
| **llama.cpp `llama-server`** | Yes: release b10549 (2026-08-21) ships `win-cuda-12.4-x64` and `win-cuda-13.3-x64` zips (+ cudart). **Use the CUDA 13 build**: ggml's CMake only adds `120a-real` for CUDA >= 12.8, so the 12.4 build runs Blackwell via PTX JIT at best | Confirmed via `ggml-cuda/CMakeLists.txt` (`120a-real` for CUDA 12.8+, "Blackwell FP4 tensor core instructions are not forwards compatible") | OpenAI-compat `/v1/chat/completions` (tools via `--jinja`, default on), `/v1/completions`, `/v1/embeddings`, `/v1/models`; native `/completion`, `/slots`, `/metrics`, `/props`, `/health`; `--api-key` | `-np N` slots + continuous batching (default), `-c`, `-ngl` (auto), `--flash-attn auto`, `-ctk/-ctv q8_0`, `--slot-save-path`, `--reasoning-format` | Best control + newest model support (Qwen3.8 GGUFs land here first). Single binary, no installer |
| **LM Studio** | Yes; headless via `lms daemon up` (llmster, `irm https://lmstudio.ai/install.ps1 | iex`) or app "run server on login"; `lms server start`, `lms load --gpu max --context-length N`, JIT load + TTL auto-unload | Vendor blog 0.3.15: RTX 50-series via CUDA 12.8 llama.cpp engine, auto-selected when driver is new enough (vendor statement, not independently tested) | Port 1234: `/v1/models|chat/completions|completions|embeddings|responses` (docs: "Codex is supported" via `/v1/responses`), native REST v0 with TTFT/tok/s stats; SDKs lmstudio-js / lmstudio-python | GUI-centric; MIT CLI | Nice for browsing/benchmarking; Ollama or llama-server is leaner for an always-on worker |
| **vLLM** | **No** ("vLLM does not support Windows natively"); WSL2 or Docker (`vllm/vllm-openai`, `--gpus=all` via Docker Desktop WSL2 backend; Blackwell needs CUDA >= 12.8 wheels) | Yes (CUDA 12.8/12.9/13.0 wheels) | OpenAI-compat server | Best batched throughput, NVFP4 (`Qwen3.8-27B-NVFP4` repos target Blackwell) | Only worth it if you need many concurrent streams; extra WSL2 memory/VRAM overhead on a 24 GB card |

**Model picks that fit 24 GB with agent-sized context** (sizes read from HF file listings, 2026-08-21; "fits" assumes ~4-6 GB left for KV cache at Q8 KV):

| Model (HF) | Type / date | Q4_K_M GGUF size | Notes |
|---|---|---|---|
| `Qwen/Qwen3.8-27B` (`unsloth/Qwen3.8-27B-GGUF` UD-Q4_K_M) | dense 27B, hybrid Gated-DeltaNet, VL, MTP, 256k ctx; released 2026-08-14 | 16.5 GB | Qwen's "most capable" open model; card claims coding/agentic gains over Qwen3.6-27B (vendor benchmark). Default pick for general + coding. Needs a llama.cpp build from the last week |
| `Qwen/Qwen3.6-27B` | dense 27B, 2026-04 | ~16-17 GB (same arch) | Mature fallback if 3.8 has runtime bugs |
| `Qwen/Qwen3.6-35B-A3B` (unsloth UD-Q4_K_M) | MoE 36B/3B active | 22.1 GB | Fast (3B active) but Q4 is tight at 24 GB; Q3 or offload experts |
| `Qwen/Qwen3-Coder-30B-A3B-Instruct` | MoE coder, 2025-07 | 18.6 GB | Proven tool-calling coder; fast |
| `Kwaipilot/KAT-Coder-V2.5-Dev` (bartowski Q4_K_M) | MoE 34.7B (qwen3_5_moe), agentic coding, 2026-07-23 | 21.4 GB | Tight |
| `google/gemma-4-26B-A4B-it` (unsloth UD-Q4_K_M) | MoE, 2026-07 | 16.9 GB | Good general model |
| `zai-org/GLM-4.7-Flash` (unsloth Q4_K_M) | MoE 31B, 2026-01 | 18.3 GB | |
| `mistralai/Devstral-Small-2-24B-Instruct-2512` (unsloth Q4_K_M) | dense 24B coder | 14.3 GB | Mistral's agentic-coding model; license tag "other" on GGUF repo, apache-2.0 on the official repo |
| `openai/gpt-oss-20b` | MoE 21B MXFP4 | 11.5-12.1 GB any quant | Reasoning effort control; native Responses-API style; cheapest VRAM |
| `nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B` (NVFP4 variant) | MoE, 2026-08 | NVFP4 (vLLM/TensorRT) | Blackwell-native format; vLLM/WSL2 only |
| Too big: `Qwen/Qwen3-Coder-Next` (80B), `GLM-5.2`, `DeepSeek-V4-*`, `Qwen3.8-2.4T-A95B` | | | |

Sources (2026-08-21): https://docs.ollama.com/windows ; https://docs.ollama.com/gpu ; https://docs.ollama.com/faq ; https://docs.ollama.com/api/openai-compatibility ; https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md ; https://github.com/ggml-org/llama.cpp/releases/latest (b10549) ; https://raw.githubusercontent.com/ggml-org/llama.cpp/master/ggml/src/ggml-cuda/CMakeLists.txt ; https://lmstudio.ai/docs/cli ; https://lmstudio.ai/docs/developer/core/headless ; https://lmstudio.ai/docs/developer/openai-compat ; https://lmstudio.ai/blog/lmstudio-v0.3.15 ; https://docs.vllm.ai/en/latest/getting_started/installation/gpu.html ; https://docs.docker.com/desktop/features/gpu/ ; HF repos listed in the table (hub API)

---

## 8. ACP (Agent Client Protocol)

- Spec: agentclientprotocol.com; repo agentclientprotocol/agent-client-protocol (Apache-2.0, ~2.1k commits). **Protocol version 1 is stable**; library releases 1.0.0 (2026-06-24) ... **1.7.0 (2026-08-20)**. SDKs: Rust crate `agent-client-protocol`, TS `@agentclientprotocol/sdk`, Python, Kotlin, Java.
- Transport: JSON-RPC 2.0 over stdio (agent is a subprocess of the client); HTTP/WebSocket "work in progress".
- Agent methods: `initialize`, `authenticate`, `logout`, `session/new{cwd,mcpServers}`, `session/load` (replays history), `session/resume` (no replay, v0.12.2 2026-04-23), `session/list` (v0.11.1 2026-03-09), `session/close`, `session/delete`, `session/prompt`, `session/cancel`, `session/set_mode`, `session/set_config_option`.
- Client methods (what *your orchestrator* must implement): `session/request_permission`, `session/update` (notification sink), `fs/read_text_file`, `fs/write_text_file`, `terminal/create|output|wait_for_exit|kill|release`, `elicitation/create|complete` (stabilized 1.7.0).
- `session/update` kinds: `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `available_commands_update`, `current_mode_update`, `config_option_update`, `session_info_update`, **`usage_update{used,size,cost?{amount,currency}}`** (added v0.10.8, 2026-02-04). Stop reasons: `end_turn|max_tokens|max_turn_requests|refusal|cancelled`.
- **Model selection IS covered** via session config options: agent advertises `configOptions[{id,name,category:"model"|"mode"|"model_config"|"thought_level",type:select|boolean,currentValue,options}]` in `session/new`; client calls `session/set_config_option` (stabilized v1.1.0 for the model category).
- What ACP does **not** cover: fork of a session (no `session/fork`); remaining-quota / rate-limit state (only per-turn `usage_update`, and agents may omit it); steering a running turn (only cancel); provider auth beyond `authenticate` methods the agent advertises; cross-session persistence guarantees (load/resume exist but storage is agent-defined); sandbox policy (mode/config options are agent-specific).
- Native servers relevant here: **Gemini CLI `gemini --acp`**, **Copilot `copilot --acp [--port]`**, **OpenCode `opencode acp`**. Adapters: **Codex** via `npx -y @agentclientprotocol/codex-acp` (spawns `codex app-server`, auth = ChatGPT login or `CODEX_API_KEY`/`OPENAI_API_KEY`, exposes modes read-only/agent/agent-full-access, model + reasoning-effort config options; zed-industries/codex-acp archived 2026-07-22 and moved to the ACP org); **Letta** via `@letta-ai/letta-acp`; **Antigravity**: none official (issue #31 open), several community `agy-acp` wrappers. Headless ACP *clients* exist (CompozyOS, Kronos, Jockey, GitKraken Kepler) -- evidence the protocol is usable as an orchestration bus, not just an editor plug.

Sources (2026-08-21): https://agentclientprotocol.com/overview/introduction ; https://agentclientprotocol.com/protocol/schema ; https://agentclientprotocol.com/protocol/session-setup ; https://agentclientprotocol.com/protocol/prompt-turn ; https://agentclientprotocol.com/protocol/session-config-options ; https://agentclientprotocol.com/overview/agents ; https://agentclientprotocol.com/overview/clients ; https://raw.githubusercontent.com/agentclientprotocol/agent-client-protocol/main/CHANGELOG.md ; https://github.com/agentclientprotocol/codex-acp ; https://github.com/zed-industries/codex-acp ; https://github.com/letta-ai/letta-acp ; https://github.com/google-antigravity/antigravity-cli/issues/31

---

## 9. Running several agents concurrently on one repo (Windows 11 Home)

| Mechanism | Works on this machine? | Notes |
|---|---|---|
| **`git worktree`** | Yes | `git worktree add -b agent/<task> D:\wt\<task> main`; `git worktree list --porcelain` for scripting; a branch can be checked out in only one worktree; `remove --force`, `prune`. Submodule superprojects "NOT recommended". Cheapest isolation: one worktree per agent run, each agent's `cwd`/`-C` pointed at it. Letta's changelog even mentions worktree creation (path-length hint on Windows: keep `D:\wt\` short; enable long paths). |
| **Codex native Windows sandbox** | Yes (elevated needs one-time admin setup; unelevated = restricted token + ACLs) | `[windows] sandbox = "elevated"|"unelevated"`; app-server `windowsSandbox/setupStart`; `sandbox_workspace_write.writable_roots` to whitelist the worktree. Per-process, so it composes with worktrees. |
| **Windows Sandbox (WSB)** | **No** -- "Windows Sandbox is currently not supported on Windows Home edition" (Microsoft Learn, 2026-03-29); also single instance only | Not an option without upgrading to Pro. |
| **WSL2** | Yes | Linux tools, vLLM, Gemini CLI's Docker sandbox, Copilot CLI all fine. GPU passthrough for WSL2 is supported. Cross-FS (`/mnt/d`) is slow -- clone worktrees inside the Linux FS if the agent runs in WSL. |
| **Docker Desktop** | Yes (Linux containers on Home via WSL2 backend; docs list Pro/Enterprise/Education as "supported" editions but state Home "only allow[s] you to run Linux containers"); NVIDIA `--gpus=all` requires WSL2 backend | Containerise *local inference* (vLLM) or a full agent (OpenCode image `ghcr.io/anomalyco/opencode`, Gemini sandbox image). Subscription CLIs need their auth dirs mounted in -- for Codex that is the `auth.json` one-per-concurrent-stream rule; for `agy` the Credential Manager does not cross into a container (use `GEMINI_API_KEY` there). |
| **Copilot CLI sandbox** | Yes; works on Dev Drive since 1.0.78; MDM-enforceable | CLI-internal. |
| **Gemini CLI `-s` sandbox** | Needs Docker/Podman on Windows | Legacy full-process sandbox. |

Practical pattern: orchestrator creates a worktree per task -> launches the agent with `cwd` = worktree and its own sandbox (`--sandbox workspace-write` / `--add-dir` / `permissions.allow write_file(<wt>)`) -> collects `turn/diff/updated` (Codex) or `git diff` in the worktree -> merges via PR. Keep *one* Codex `auth.json`-backed stream per runner as OpenAI's CI guidance says; fan-out inside Codex via `thread/start` on one app-server process rather than many processes.

Sources (2026-08-21): https://git-scm.com/docs/git-worktree ; https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/ ; https://docs.docker.com/desktop/setup/install/windows-install/ ; https://docs.docker.com/desktop/features/gpu/ ; https://learn.chatgpt.com/docs/windows/windows-sandbox ; https://learn.chatgpt.com/docs/auth/ci-cd-auth

---

## 10. Cross-agent comparison

| | Codex (ChatGPT Pro) | Antigravity `agy` (Google AI Pro) | Gemini CLI (API key now) | Copilot CLI | OpenCode | Letta | Local (Ollama/llama-server) |
|---|---|---|---|---|---|---|---|
| Headless JSON stream | `exec --json` JSONL | `-p --output-format stream-json` | `-p --output-format stream-json` | `-p` text only (JSON via SDK) | `run --format json` | `-p --output-format stream-json` | OpenAI SSE |
| Typed server / SDK | app-server JSON-RPC + TS/Py SDK | SDK is API-billed (not subscription) | `@google/gemini-cli-sdk` (thin) | SDK (6 langs, GA) over `--server --stdio` | REST+SSE server, `@opencode-ai/sdk` | `@letta-ai/letta-agent-sdk`, bidirectional stdin JSON | HTTP |
| Resume / fork / steer / interrupt | id / yes / yes / yes | `--continue`/`--conversation` / interactive `/fork` only / no / kill | `--resume` / no / no / kill | `--resume`,`--session-id` / no / no / SDK | `--session`,`--fork` / yes / no / `abort` | `--conversation` / no / no / kill | n/a |
| Programmatic approvals | app-server requests | **no** (settings allow-list or skip-all) | ACP only | SDK/ACP callbacks | REST/SDK/ACP | `control_request` on stdin; SDK `canUseTool` | n/a |
| Native ACP | adapter (`codex-acp`) | none (community) | `--acp` | `--acp` | `acp` | adapter | n/a |
| Model select / list | `-m`, `model/list` | `--model`, `agy models` | `-m` | `--model`, `/model`, SDK list | `--model provider/model`, `opencode models` | `--model handle` | `/v1/models` |
| Quota read | `account/rateLimits/read`, `account/usage/read` | `/usage` interactive only | `/stats` interactive | `/usage` interactive; no per-user API | n/a (provider-side) | n/a | n/a |
| Per-run tokens | `turn.completed.usage` | `result.usage` | `stats` | SDK events (not verified) | `step_finish.tokens` | `usage_statistics` | `usage` in response |
| Windows native | yes + sandbox | yes | yes (Win11 24H2+) | PowerShell 6+ | yes (WSL recommended) | unverified (works) | yes (vLLM no) |
| Hooks / MCP / instructions | hooks, MCP, AGENTS.md, skills, `developer_instructions`, `dynamicTools` | hooks.json, mcp_config.json, skills/rules/agents, plugins | hooks, MCP, GEMINI.md, extensions | hooks (SDK + CLI), MCP, custom instructions, plugins/skills | agents, permissions, MCP, rules | skills, mods, memory blocks, cron | n/a |
| ToS for orchestrating the **official binary** under your own subscription | Sanctioned (pricing page names SDK/app-server/CLI) | Not addressed; only third-party *clients* prohibited | n/a (API key) | Not addressed; SDK explicitly subscription-gated | n/a (harness) | n/a | n/a |
| ToS for reusing the **OAuth token** elsewhere | Outside documented envelope (grey) | **Prohibited** (bans) | **Prohibited** | Not addressed | -- | -- | -- |

---

## 11. Safest, most capable integration path per agent (ranked)

1. **Codex**: `codex app-server` over stdio, one long-lived process, `thread/start` per worker, answer `item/*/requestApproval` yourself, poll `account/rateLimits/read` before dispatch. Fallback: `codex exec --json --ask-for-approval never --sandbox workspace-write` per task. Avoid: extracting `auth.json` tokens or the experimental WS listener.
2. **Google AI Pro**: **Antigravity CLI** `agy -p --output-format stream-json` per task with an explicit `permissions.allow` list in `settings.json` (not `--dangerously-skip-permissions`), `--conversation` for continuity. Accept that approvals are not brokerable and quota is not scriptable. Keep cadence modest: Google's ban wave hit automated token reuse, and no staff answer exists for CLI wrappers. Avoid entirely: OpenCode/OpenClaw-style Antigravity or Gemini OAuth reuse. For bursty/parallel work switch `agy` to `GEMINI_API_KEY` mode or use Gemini CLI `--acp` / `-p` with an API key.
3. **Copilot**: the **Copilot SDK** (spawns `copilot --server --stdio`) for typed events + permission callbacks; or `copilot --acp --port N` if you standardise on ACP. Fallback: `copilot -p -s --allow-tool=...`. Budget by AI credits; no API to read them -- parse `/usage` or the billing page.
4. **Local models**: `llama-server` (CUDA 13 build) or Ollama with `OLLAMA_NUM_PARALLEL`/`OLLAMA_CONTEXT_LENGTH` tuned, exposed as an OpenAI-compatible provider to OpenCode/Letta/Copilot-BYOK/Codex `model_providers`. Default model Qwen3.8-27B UD-Q4_K_M (16.5 GB); gpt-oss-20b when you need two models resident.
5. **OpenCode**: use as the *harness for local/API-key models* (`opencode serve` + SDK, or `run --format json --auto`). Do not use its subscription logins for OpenAI/Google; its OpenAI OAuth path is also currently broken per its own issue tracker.
6. **Letta**: use when you want persistent memory across tasks; `--input-format stream-json` bidirectional mode gives a full permission loop; point it at local models or API keys.
7. **ACP as the common bus**: viable today for Gemini CLI, Copilot, OpenCode, Codex (adapter), Letta (adapter); not for Antigravity. Budget for a per-agent sidecar for quota/fork/steer, which ACP does not model.

---

## 12. What I could not reach / did not verify

- `openai.com/policies/terms-of-use` and `row-terms-of-use`: HTTP 403 (twice); web.archive.org blocked by the fetch tool. help.openai.com article 11369540 ("Using Codex with your ChatGPT plan"): 403; a search snippet attributes to it that the Services Agreement prohibits "Reselling access or using ChatGPT to power third-party services" -- unread by me.
- `learn.chatgpt.com/docs/local-models`: 404; Codex `--oss` flag therefore unverified this session.
- Gemini CLI stream-json per-event field names: docs list only event kinds; the repo docs path 404'd.
- Copilot `--output-format json`: could not find it in official docs or changelog; unverified either way. Copilot SDK abort/usage events: README extract did not cover them.
- `@google/gemini-cli-sdk` npm page: 403; README minimal.
- Antigravity `/docs/cli/` index and `/docs/sdk/` pages: 404 (content gathered from sibling pages + GitHub READMEs). Hook event names for `agy` not read.
- GitHub Copilot Product Specific Terms PDF (March 2026) was extracted locally with pypdf: it contains no third-party-client clause, and it is itself deprecated for new subscriptions in favour of the Generative AI Services Terms.
- Letta Windows support: not stated in docs.
- LM Studio Blackwell support: vendor blog only.
- I did not run any of these CLIs; all command lines are transcribed from docs.
