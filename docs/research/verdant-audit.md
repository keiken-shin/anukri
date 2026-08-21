# Verdant audit — agent orchestration core readiness (2026-08-21)

Repo: D:\Projects\Experimental\meow\verdant (Tauri 2 + React 19, ~9.4k TS / ~1.8k Rust, main branch, remote keiken-shin/verdant)

## 1. Pipeline editor
- 3 node types (`inputNode`, `llmNode`, `outputNode`), reactflow edges. `PipelineNodeData = {label, content?, modelId?, systemPrompt?, status?, result?}`. One pipeline, hardcoded seed graph.
- **Executor exists but is inlined in the component**: `src/components/pipelines/PipelineEditor.tsx:72-162`. Kahn topo-sort, `Map<nodeId,string>` output passing, multi-input via `inputs.join('\n\n')`, per-node status writes.
- Limits: `providerRegistry.createOllama` hardcoded (line 107), string-only edge payloads, no cancellation (Stop button disabled while running), no retries, no result persistence, fail-fast on first error, no cycle detection.
- **Persistence: none.** No `pipelines` table, no invoke in `pipelineStore.ts`, no zustand persist.
- Reuse: store (~110 lines) and topo-sort are keepable; widen node types, move executor into a service, add `stepKind`, add persistence.

## 2. Provider abstraction
- `LLMProvider` (`src/types/index.ts:222-232`) is strictly chat-completion shaped: `endpoint` required; `ProviderType` closed union (`ollama|openai_compat|lmstudio|localai|vllm`) which is also a DB column; surface = chat/streamChat/listModels/healthCheck; no lifecycle, no session handle, no cwd. `StreamChunk` = text deltas only.
- One implementation (`OllamaProvider`). Registry has one factory `createOllama` + import-time side effect. **5 call sites bypass the abstraction** (ChatPage, PipelineEditor, LLMNode, useModels, KnowledgeGraphPanel).
- Streaming: `@tauri-apps/plugin-http` fetch, NDJSON, `<think>` tags synthesized (`ollama.ts:208-240`). AbortSignal honored.
- Tools: `src/services/toolExecution.ts` (34 lines, one hardcoded `web_search`) → `invoke('execute_tool')` → `src-tauri/src/tools/mod.rs` string-match → `search.rs` (blocking reqwest + scraper on DDG HTML). Sync, no streaming, no permissioning.

## 3. Rust side
- ~50 commands in one flat `generate_handler![]` (`lib.rs:23-93`).
- **DB: single `Connection` behind `std::sync::Mutex`** (`db.rs:4-6`); every command is sync `pub fn` taking `State<Database>`. WAL + FKs on. Hand-rolled `if version < N` migrations via `include_str!`.
- **No subprocess management** (zero `Command::new`/`tokio::process`/`.spawn(`).
- **No event emission** to frontend (zero `.emit(`/`listen(`). All traffic is request/response invoke; streaming happens in the webview over HTTP.
- **No sidecar config**: no `externalBin`, no `tauri-plugin-shell`, no shell permission in `capabilities/default.json`.
- Commit 7024fb5 "custom tauri sidecars" added no sidecars — it added the agent tool-call loop, `tools/`, migration 009, tool-call UI, and `src-tauri/.cargo/config.toml` (a crates.io mirror config: rsproxy.cn). Treat "sidecars exist" as false.
- Permission surface: `core:default`, `opener:default`, `http:default` allowing `http://**` and `https://**`, `dialog:*`, `fs:default` + app read/write. `"csp": null`.

## 4. Data model
12 tables (migrations 001–009): `schema_version, providers, sessions, messages, memories, graph_nodes, graph_edges, graph_extractions, settings, projects, project_files, personas`. "Objects" is a filesystem store under `app_data_dir/objects` (`commands/objects.rs`: store/read_base64/read_text/delete).

| Existing | Maps onto | Fit |
|---|---|---|
| objects (fs) | Artifact blobs | Clean; needs metadata table |
| graph_extractions | Execution ledger row | Close (status, model_id, timestamps, counts, FK) — template |
| messages (parent_id DAG, tool_calls, tool_call_id) | Step/AgentSession transcript | Good |
| sessions | AgentSession | Partial: no status/exit code/cwd/parent execution |
| projects | Workspace | Clean (+persona_id, file KB) |
| personas | Agent role/system prompt | Clean |
| providers | Agent backend | Poor (endpoint NOT NULL, api_key; needs command/args/cwd/env) |
| memories, graph | — | Orthogonal |

Missing entirely: Task, Execution, Step, Artifact metadata, routing rules, run queue, cost/token ledger, pipelines table.

**Bug:** `fork_session` (`commands/sessions.rs`) copies only `role, content, model_id, created_at, sort_order, parent_id` — silently drops `attachments`, `tool_calls`, `tool_call_id`.

## 5. Frontend
- BrowserRouter, 10 routes under one `AppShell`. Index = ProjectsPage.
- 12 zustand stores, no middleware: sessionStore, messageStore, providerStore, settingsStore, projectStore, personaStore, memoryStore, graphStore, canvasStore, pipelineStore, uiStore, confirmStore.
- Turn flow `ChatPage.tsx:187-406` (`handleSend`): create session → find active leaf → persist user msg → rebuild history via parent_id → hydrate attachments → `createOllama` per turn → system msgs (project context budgeted at 80% num_ctx via `buildProjectContext`, persona, canvas instruction) → `runStreamLoop` (recursive: streamChat → persist assistant w/ tool_calls → executeToolCall → persist tool msg → recurse).
- Graph extraction is manual (KnowledgeGraphPanel button), not in the turn flow.
- **Blockers:** `runStreamLoop` has no iteration cap; `messageStore` holds ONE global streaming slot (`streamingContent`, `isStreaming`, `streamingSessionId`, single `abortController`) — concurrent agents would interleave.
- Canvas/artifacts: parsed at render in `MessageBubbles.tsx` (fenced block + `filename=` comment) → `canvasStore.registerArtifact` → `CanvasPanel.tsx` (code or sandboxed iframe, version dropdown). In-memory only; `clearSession()` on session change.

## 6. Health
- Vite 7, React 19, Tailwind v4 (CSS-first), TS strict (noUnused* off), `build = tsc && vite build`, alias `@/*`.
- **Tests: none** (playwright in devDeps, unused). **Lint: none.**
- Debt: `ChatPage.tsx` 834 lines; `handleSend` (~220) and `handleRegenerate` (~90) duplicate setup and have drifted (regenerate omits persona and doesn't call `runStreamLoop` → can't handle tool calls). Parent-tracing legacy fallback duplicated 4×. `providerStore.fetchModels` is a dead stub. No error boundaries. `csp: null`, `http://**`.
- `.remember/` = agent scratch, irrelevant. `.vscode/` = extension recs only.

## 7. Verdict
**Reuse as-is:** PipelineEditor executor walk (lift to service); pipelineStore; pipeline node chrome; `objects.rs`; migration ladder pattern; `graph_extractions` as ledger template; `messages` tree; personas/projects/project_files; `sessionContext.ts` (budgeted context assembly); ui/*, AppShell, Sidebar, confirmStore; canvasStore + CanvasPanel (add persistence).

**Replace:** `LLMProvider` (add sibling `AgentBackend`, don't widen); `providerRegistry`; toolExecution + tools/mod.rs; messageStore streaming singleton (key by run id); ChatPage handleSend/handleRegenerate (extract `runTurn()`); sync Mutex DB for ledger writes (defer); `providers` table for agent backends.

**Build from zero:** subprocess spawn + lifecycle, tauri emit streaming, externalBin/shell capability, Task/Execution/Step/Artifact schema, router, run queue, cancellation propagation.

**Recommendation: new `core/` module with a hard boundary — not extend-in-place, not a repo split.** `src/core/` (backends, run executor, ledger client, event bus) + `src-tauri/src/agents/` (spawn/stream/kill) + migration 010. Core imports `types/` and `invoke` only; app touches core via one store and a `/runs` route.

Blast radius: new core — small/additive. Reuse pipeline executor — small. messageStore run-keyed — medium (ChatPage, AssistantMessageGroup, MessageBubbles, ChatInput, ProjectChatTab, ContextIndicator). Rework LLMProvider — large, avoidable. Async DB — large, defer.

Fix before building on top: `fork_session` column drop; `runStreamLoop` recursion cap.
