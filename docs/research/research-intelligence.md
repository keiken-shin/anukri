# The Intelligence Layer for a Multi-Agent Coding Cockpit: What's Known, What Works, What's Novel

Research date: 2026-08-21. Method: primary papers, primary repos/docs, dated citations. Source weight is named in-sentence (paper / vendor / blog). All sections complete.

## 0. TL;DR

1. **Routing between bare models is commodity** (FrugalGPT 2023, RouteLLM 2024, OpenRouter/Not Diamond, Martian; RouterArena benchmark at ICLR 2026). **Routing between agents (harness + model) is not**: the closest paper, Agent-as-a-Router / ACRouter (Jun 2026), still routes models inside one fixed harness. Meanwhile three independent 2026 sources show the harness moves results by 20+ points for the same model (Terminal-Bench 2.0: Claude Opus 4.6 at 75.3% in one harness, Claude Code itself at rank 50+). The arm must be (harness, model, config).
2. **Cold-start bandits lose to "always use the best agent" for thousands of rounds** (OrcaRouter's own table: LinUCB cold start 69.8 vs static 70.3; warm-started 73.5-74). At 5-50 tasks/week the only viable learner is one that *starts from rules / public priors as pseudo-counts*, learns over a ~15-dim hand-built context with Beta-Thompson sampling per (arm, bucket), runs in shadow mode first, and uses execution-grounded reward.
3. **Task difficulty is predictable pre-hoc from repo structure** (AUC 0.86 with 54 deterministic features; repo scale and structure dominate, prompt text alone is near useless at AUC 0.60), and **P(success) decomposes additively into model + scaffold + difficulty** (Agent Psychometrics IRT: AUC 0.92-0.93 for unseen model/scaffold combinations). Cross-benchmark transfer of difficulty is weak (rho 0.23), so per-user re-learning is required, not optional.
4. **Heterogeneous plan/implement/verify chains pay off conditionally**: up to +44% accuracy or 1.4-12x cheaper at equal accuracy (AgentCARD), but reversing roles costs up to -36%, teams hurt when the single agent is already strong (TeamBench), and **LLM verifiers rubber-stamp 49% of failing work**. Tests are the verifier; the LLM is the explainer.
5. **Private benchmarking is solved at the runner level**: Harbor (Terminal-Bench authors) already runs claude-code / codex / gemini-cli / copilot-cli as black boxes on containerized tasks with a reward file; Inspect's sandbox bridge captures every model call through a local proxy. **Nobody has put a persistent personal outcome ledger and a learned router on top.** That is the product.
6. **Ledger**: emit OTel GenAI spans (still "Development" stability; moved to its own repo Jun 2026) for portability, attach Langfuse-style scores for outcomes, and keep a small, stable, router-facing `runs` table of your own. Claude Code and Gemini CLI already export OTLP; Codex only interactively; Copilot CLI's programmatic surface is unstable.


## 1. LLM / agent routing research

### 1.1 The lineage (bare-model routing)

| System | Year | What it routes | Features / method | Reported gain | Weight of source |
|---|---|---|---|---|---|
| FrugalGPT (Chen, Zaharia, Zou, Stanford) | May 2023 | cascade of models, cheap-first with a learned "accept?" scorer | per-query quality scorer on (query, answer); sequential try-then-escalate | matches GPT-4 "with up to 98% cost reduction or improve accuracy over GPT-4 by 4% at same cost" on classification-style tasks (HEADLINES, OVERRULING, COQA) — paper, arXiv:2305.05176 | primary paper; tasks are short-answer, not agentic |
| RouteLLM (Ong et al., LMSYS/Berkeley) | June 2024 | binary strong-vs-weak model choice | trained on ~80k Chatbot Arena human-preference battles + augmentation; router variants: similarity-weighted ranking, matrix factorization, BERT classifier, causal-LLM classifier | ">2x cost reduction in certain cases without compromising quality"; routers transfer when strong/weak pair is swapped — paper, arXiv:2406.18665 | primary paper |
| Martian | Nov 2023– | commercial per-query router | "model mapping" interpretability claim; no public method paper | claims to beat GPT-4 on openai/evals by routing — vendor press release | vendor claim, unverifiable |
| Not Diamond / OpenRouter Auto Router | 2025– | commercial per-query router across a curated pool | "meta-model" trained on your prompts + candidate responses + eval scores; OpenRouter's `openrouter/auto` is powered by Not Diamond, no surcharge, response `model` field reveals choice — OpenRouter help center and blog | vendor docs; useful as API shape, not as evidence of gains |
| RouterArena (ICLR 2026, RouteWorks) | Oct 2025 / Jan 2026 | benchmark for routers | standardized dataset with per-domain difficulty levels; live leaderboard including commercial routers | leaderboard top entries ~72 Arena score / ~75% accuracy at ~$1 per 1K queries — paper, arXiv:2510.00202 | independent benchmark |
| Survey: Dynamic Model Routing and Cascading (arXiv:2603.04445) | Mar 2026 | taxonomy | — | — | survey |

What features actually carry signal in this lineage: query embeddings (sentence-transformer / BERT / E5-class), sometimes lexical features, and per-model historical win-rates. None of the bare-model routers use repo state, tool availability, or the user's own outcomes.

### 1.2 Routing between AGENTS (harness + model), 2025–2026 — the directly relevant work

**Agent-as-a-Router / ACRouter (Zhou et al., NUS + Alibaba DAMO + UC Berkeley + HKUST, arXiv:2606.22902v3, 26 June 2026).** The closest published analogue to the requested system. It routes coding tasks among 8 frontier models (Claude Opus/Sonnet 4.6, GPT-5.4, Qwen3-Max/3.5-Plus, GLM-5, Kimi-K2.5, MiniMax-M2.7), formalized explicitly as a contextual bandit with cumulative regret as the metric, using a Context-Action-Feedback loop:

- Context = task prompt + metadata + a memory of past verified outcomes (FIFO vector store, 20K cap, cosine kNN).
- Action = an orchestrator that combines (a) "DimensionBest" priors per task dimension, (b) kNN over similar historical tasks, (c) a fine-tuned 0.8B policy, via weighted voting.
- Feedback = a verifier that grounds reward in execution (sandboxed tests, AST validity, LLM-judge) rather than human preference.

Numbers (their CodeRouterBench, ~10K tasks, 9 in-distribution dimensions + 176 agentic OOD tasks drawn from SWE-bench Verified, LongCLI-Bench, FeatureBench, SWE-CI):
- In-distribution: ACRouter 49.98% avg perf vs oracle 57.00%, vs best single model (always Opus 4.6) 43.83%; regret 205.5 vs 387.1.
- Static classifiers (LogReg, RouteLLM-BERT, TF-IDF+MLP): 46–47%. Plain online bandits (LinUCB, LinTS): 46–47%.
- OOD agentic tasks (176): ACRouter 62.50% vs always-Opus 57.14%; **static classifiers collapse to 8–21%**; plain bandits 46–50%.
- Cost: ACRouter perf/$ 3.79 vs always-Opus 1.29 (ID).
- The headline mechanistic finding: giving an LLM router the per-dimension performance statistics alone lifts it from 41.41% to 47.74% (+15.3% relative) — the paper's thesis is that routers fail from *information deficit*, not reasoning deficit.

Limitations they state: cache-hit rates unobservable so cost is estimated from list prices; OOD runs capped at 40 agent steps; only one instantiation of the framework tested. Note it routes **models inside one fixed harness**, not across Claude Code / Codex CLI / Gemini CLI harnesses — nobody has published that.

**EvoRoute (Zhang et al., arXiv:2601.02695, 7 Jan 2026).** Routes among agents in a multi-agent system using Thompson sampling over experience profiles built from past task outcomes; evaluated on GAIA, SWE-bench, X-Bench, MLE-Bench. I could only extract the method from the PDF, not the result tables (see §10). Relevant as prior art for "experience-driven" self-routing with a Bayesian bandit.

**Harness matters as much as model — three independent 2026 sources agree:**
- Position paper from Tessl (Gorinova et al., arXiv:2606.17799, June 2026, KDD 2026 Agentic SE workshop): the same Claude Opus 4.6 shows "success rates varying by 20 percentage points or more" across harnesses on Terminal-Bench; AI21 reports 2–3x resolve-rate swings from model swaps at fixed scaffold; real-world acceptance rates 35–64% vs >70% benchmark scores. They propose mandatory (model, harness version, environment, dataset version) metadata on every score.
- "Stop Comparing LLM Agents Without Disclosing the Harness" (Zhang et al., arXiv:2605.23950, 26 May 2026): argues for a harness disclosure schema (prompts, tool specs, error recovery, environment assumptions).
- Agentic Harness Engineering (arXiv:2604.25850, Apr 2026, code on GitHub): with the model frozen, ten automated harness-evolution iterations lift Terminal-Bench 2 pass@1 from 69.7% to 77.0% (GPT-5.4), passing the human-designed Codex CLI harness at 71.9%. The evolvable components are system prompts, tool descriptions/implementations, middleware, skills, sub-agents, memory.

Implication for the router: the arm must be (harness, model, config) — not the model. A router that only learns "Claude vs GPT" throws away the largest effect.

### 1.3 Failure modes reported across the routing literature

1. Distribution shift kills static routers: ACRouter's classifiers trained on single-turn tasks collapse to 8–21% on agentic tasks. A personal router trained on last month's tasks will face the same thing when the user changes projects.
2. Reward is the bottleneck, not the policy: every paper that reports strong gains has execution-grounded reward (tests, AST, sandbox). Preference-trained routers (RouteLLM) are trained on chat arenas, not on code outcomes.
3. Cost estimates are fictional under subscriptions and caching (ACRouter §5.3 admits this). For a user on flat-rate plans, "cost" must be re-defined as quota consumption and wall-clock, not dollars.
4. Commercial routers are black boxes; none expose per-user learning from the user's own outcomes (Not Diamond lets you *train* on your eval data, but that is an offline batch, not an online loop).


## 2. Online learning for routing

### 2.1 What the bandit literature actually shows for LLM routing

- **BaRP, "Learning to Route LLMs from Bandit Feedback: One Policy, Many Trade-offs"** (Wei et al., Virginia Tech / USC / Adobe, arXiv:2510.07429, Oct 2025): trains a contextual-bandit router under the deployment-realistic constraint that only the chosen model's outcome is observed, with a user preference vector (accuracy-vs-cost) as part of the context so the trade-off is tunable at inference without retraining. Reports beating strong offline routers "by at least 12.46%" and the largest LLM "by at least 2.45%" on QA/reasoning benchmarks with binary correctness reward. Baselines: LinTS, LinUCB, epsilon-greedy, GraphRouter, RouterDC.
- **OrcaRouter** (Continuum AI, arXiv:2605.30736, 29 May 2026; vendor-authored, but with a public RouterArena entry): LinUCB over lexical + MiniLM sentence-embedding features, one ridge regressor per arm. The table that matters for a personal system (RouterArena, 8,400 queries):

  | Strategy | Arena score | Notes |
  |---|---|---|
  | Always best single arm (DeepSeek-chat) | 70.31 | static baseline |
  | Vanilla LinUCB, cold start | 69.81 +/- 0.40 | **below** the static baseline |
  | LinTS, cold start | 70.00 +/- 0.42 | collapses to ~2 arms |
  | eps-greedy LinUCB, cold start | 70.71 +/- 0.25 | |
  | Round-robin warmup + UCB, cold start | 70.74 +/- 0.08 | |
  | Full-information offline warm-start (batch fit) | 73.54 to 74.05 | |
  | Oracle | 80.72 | |

  Reading: with thousands of queries and **no warm start**, classical contextual bandits barely match "always use the best model". The gain comes from the offline full-information warm start (evaluating every arm on a probe set), after which online bandit feedback refines. The authors explicitly flag under-exploration in the cold-start partial-information regime.
- **ACRouter** (section 1.2) reaches the same conclusion from a different angle: plain LinUCB/LinTS land at 46-47% vs 49.98% for their memory+prior+kNN system, and the single biggest lift came from simply exposing per-dimension performance statistics to the router.
- **EvoRoute** (section 1.2): Thompson sampling over experience profiles; claims up to 80% cost and 70% latency reduction at sustained accuracy on GAIA/BrowseComp+ when bolted onto existing agent systems (paper, Jan 2026; per-benchmark accuracy table not extracted, see section 10).
- **Correlation-aware bandits with surrogate rewards** (arXiv:2607.09015, Jul 2026) and **ParetoBandit** (arXiv:2604.00136, Apr 2026) extend this to correlated arms and budget pacing under non-stationarity. Relevant because agents sharing a base model are correlated arms, and subscription quotas are exactly a budget-pacing problem.
- **Warm start from offline preference data** is theoretically grounded: warmPref-PS (arXiv:2406.09574, rev. May 2025) gives a Bayesian regret analysis for posterior sampling warm-started from offline preference data while modelling the competence of the data source.

### 2.2 What 5-50 tasks/week buys you (arithmetic, not literature)

At 5-50 tasks/week a user generates roughly 250-2,500 labelled outcomes per year, spread across perhaps 5-8 arms (Claude Code, Codex CLI, Gemini CLI, Copilot CLI, 1-3 local models, a few chained workflows) and across shifting projects. LinUCB regret scales like O(d * sqrt(T) * polylog), and the truncation analysis of Tr-LinUCB (arXiv:2202.11735) puts the useful exploration phase at about S = C * d * log(T) rounds; with d in the tens and 8 arms, that is hundreds of rounds of exploration before exploitation is trustworthy, i.e. most of year one. The OrcaRouter table above is the empirical confirmation: cold-start bandits do not beat the best static arm in the first few thousand rounds.

Consequences:
1. **A learner that starts from zero will be worse than "always use your favourite agent" for months.** The only way to be better than rules early is to *start from the rules* (or from public per-arm statistics) as a prior and let the user's data move the posterior.
2. **Reduce the problem before learning it.** Do not learn over raw embeddings. Learn over a small, hand-designed feature vector (section 3) with a per-arm Bayesian model; this is what OrcaRouter and ACRouter's DimensionBest prior both do. A 10-20-dimensional context with 6-8 arms is learnable within a few hundred outcomes; a 384-dim embedding is not.
3. **Hierarchical pooling is the classic fix for cold start** (hierarchical / empirical-Bayes bandits, e.g. arXiv:2601.14333, arXiv:2105.02873): share statistics across (a) task categories, (b) arms that share a base model, (c) a global prior from public benchmarks. A new project inherits the user's cross-project posterior; a new arm inherits its model family's posterior.
4. **Thompson sampling over Beta posteriors per (arm, coarse context bucket)** is the minimum viable learner: trivial to implement, handles non-stationarity with a forgetting factor, and is what EvoRoute, BayesCNS (arXiv:2410.02126) and most production personalization systems use. It loses to LinUCB on regret bounds but wins on not needing the feature engineering to be right.
5. **Preference feedback vs scalar reward.** Sparse thumbs-up/down from one user is noisy and recency-biased. Execution-grounded reward (tests pass, lint clean, diff not reverted) is what every successful routing paper uses; human preference should be a tie-breaker and a weight, not the primary signal. Dueling-bandit / Bradley-Terry formulations make sense only when the system deliberately runs two arms on the same task (an A/B duel), which a personal user can afford a few times a week and which is the single most informative data point the system can collect.

### 2.3 Minimum viable learner that beats hand-written rules

- **Arms:** (harness, model, config) tuples plus named workflows (e.g. plan:Gemini -> implement:Codex -> verify:Claude). Keep it under ~10 active arms; retire arms that have not won in N weeks.
- **Context:** the ~15 features in section 3, bucketed coarsely (3-4 levels each) so Beta posteriors per (arm, bucket) fill up.
- **Prior:** hand-written rules expressed as pseudo-counts (e.g. "Claude Code on TypeScript refactors: Beta(8,2)"), optionally seeded from public per-harness scores (Terminal-Bench 2.0 leaderboard, section 4) scaled down to a few pseudo-observations so the user's own data overrides them quickly.
- **Policy:** Thompson sampling with (a) a hard-constraint filter first (quota exhausted, needs-browser but arm has no browser, risk=high and arm is auto-approve, etc.), (b) sampling among survivors, (c) a cost/latency penalty in the utility, (d) a forgetting factor (exponential decay of counts, half-life ~8 weeks) for non-stationarity when vendors ship new models.
- **Guardrail against being worse than rules:** run the bandit in *shadow mode* for the first ~50 outcomes (log what it would have chosen, act on the rule) and only switch it on when its counterfactual win-rate on duels and matched contexts is at least as good as the rules. This is the frozen-vs-adaptive deployment split OrcaRouter describes.
- **Upgrade path:** once more than ~500 outcomes exist, replace Beta-per-bucket with a per-arm Bayesian logistic/ridge model over the feature vector (LinTS), warm-started from the bucket posteriors. ACRouter's kNN-over-past-tasks memory is a cheap add-on at that point.


## 3. Task featurization

### 3.1 What predicts agent success on coding tasks (measured, not guessed)

- **Al-Haque and Johnson, "What Makes Software Issue Resolution Tasks Difficult for Agents?"** (arXiv:2608.18280, 18 Aug 2026): 45,769 tasks from SWE-Smith + SWE-rebench across 1,553 repos; agent = Qwen3-Coder-480B in OpenHands v0.52.1. An XGBoost model over **54 deterministic features** predicts any-success with AUC 0.863 (MCC 0.549). SHAP ranking: (1) patch fragmentation (lines deleted, hunk count, inter-hunk gaps), (2) repository scale (file count, size, directory breadth), (3) repository structural complexity (nesting depth, basename collisions), (4) prompt linguistic complexity, which alone gives only AUC 0.599. Caveat: patch features are post-hoc (known only after a solution exists), so for *pre-hoc* routing only repo and prompt features are usable; the paper shows repo features still carry most of the pre-hoc signal. Single agent, single scaffold; generalization unproven.
- **Agent Psychometrics** (Ge, Kryvosheieva, Fried, Girit, Hariharan, arXiv:2604.00594v2, Jul 2026): IRT model P(success) = sigmoid(theta_LLM + theta_scaffold - difficulty), with task difficulty predicted from embeddings of (problem statement, repo context, tests, gold solution) plus an LLM-judge rubric for complexity/verifiability. Held-out task AUC 0.763-0.841; **unseen (LLM, scaffold) combinations where each component was seen separately: AUC 0.923-0.930**; new benchmark: 0.674-0.696. This is the strongest evidence that an additive model + harness decomposition works and that a personal system can predict a never-tried combination from its parts.
- **Predicting Task Difficulty Without Rollouts** (Krsteski and Meyer, Andromede AI, arXiv:2608.05797, 6 Aug 2026): 415K agent-task outcomes, 5,230 tasks, 497 agent configs, 17 benchmarks. Rasch-model difficulty predicted from token entropy, embeddings, cross-scorer disagreement, structural metadata: Spearman rho = 0.399 in-distribution, **0.225 leave-one-benchmark-out**. Entropy was the strongest feature family. Lesson: cross-domain difficulty transfer is weak; difficulty must be re-learned per user/project, which is exactly what the ledger enables.
- **ACRouter's CodeRouterBench** (section 1.2) uses a 10-way task taxonomy that is a reasonable default for a domain feature: code generation, algorithm design, bug fixing, code completion, refactoring, data science, multi-language, code understanding, test generation, agentic programming.
- **Terminal-Bench 2.0** uses 16 categories (software engineering, security, scientific computing, data science, games, debugging, ...), and **Harbor's task.toml** carries `difficulty`, `category`, tags, resource needs (GPU, network mode: public / no-network / allowlist): a ready-made, tool-supported vocabulary for needs-network, needs-GPU, category.

### 3.2 A cheap pre-hoc feature vector (all computable locally in under 1 s, no API call)

| Feature | How to compute | Evidence it matters |
|---|---|---|
| domain (10-way) | keyword rules on the prompt, fall back to the local model | ACRouter DimensionBest prior alone was worth about +4 points |
| primary language(s) | extension histogram of files touched / `git ls-files` | multi-language is its own hard dimension in CodeRouterBench |
| repo scale bucket | file count, LOC, max dir depth | #2 SHAP feature in Al-Haque and Johnson |
| structural complexity | nesting depth, duplicate basenames | #3 SHAP feature |
| scope estimate | number of files/symbols the prompt names; `git grep` hit count for named identifiers | pre-hoc proxy for patch fragmentation (#1 feature, otherwise post-hoc) |
| test harness present and green | detect pytest / vitest / cargo test / go test and run them once | decides whether execution-grounded reward is available at all |
| needs-browser / needs-vision / needs-network | keywords + attachments + Harbor-style network flag | hard constraint on arm eligibility |
| risk class | touches auth/payments/migrations/CI/secrets paths; destructive verbs | hard constraint (forbid auto-approve arms) |
| prompt length + entropy under the local model | one forward pass of the local model | entropy was the top feature family in arXiv:2608.05797 |
| user's historical pass rate on this repo, per arm | from the ledger | the personal signal nothing public has |
| quota / latency state per arm | from telemetry (section 6) | cost terms in the utility |

An LLM-judge rubric from the local model (Agent Psychometrics style: complexity, verifiability, ambiguity on 1-5) is a worthwhile optional second stage; it costs no API spend and improved IRT difficulty prediction in that paper.


## 4. Agent-level evaluation and personal benchmarks

### 4.1 Public benchmarks: what they measure and what they hide (Aug 2026)

- **SWE-bench Verified** (500 tasks) is saturated: third-party trackers list top models at 95-97% as of Aug 2026 (BenchLM, llm-stats are aggregators of self-reported numbers; treat with care). swebench.com's official board also runs a **"Bash Only" / mini-SWE-agent** track that holds the scaffold fixed (under-100-line agent, bash only) so model differences are isolated: the only public board where the harness is controlled.
- **SWE-bench Pro** (Scale AI, 276 public tasks, +/- 5-6 point CIs): Scale's standardized-scaffold board vs lab self-reports on their own scaffolds differ by 15-20 points for the same model family (Morph aggregator page, Aug 2026, vendor-run). The gap *is* the harness effect.
- **Terminal-Bench 2.0** (89 tasks, 16 categories, via Harbor; tbench.ai leaderboard fetched 2026-08-21): top is NexAU-AHE (GPT-5.5) 84.7%; Codex CLI (GPT-5.5) 82.2% at rank 4; **Claude Code sits at ranks 50/61/85/95/108 and Gemini CLI at 40/45/68/124/132**, while "Capy" with Claude Opus 4.6 scores 75.3%: the same model spans more than 20 points across harnesses. Open-weight entries start around rank 110.
- **OSWorld-Verified**: computer-use agents went from 12% (Apr 2024) to about 85% (Jun 2026); human baseline 72.4% (aggregator blogs and vendor posts; the OSWorld leaderboard itself was not fetched). **WebArena-Verified** exists with audited tasks and deterministic evaluators; no reliable 2026 SOTA number retrieved.
- **SWE-rebench** (Nebius, NeurIPS 2025) and **LiveCodeBench** are the contamination-controlled, continuously refreshed options; SWE-rebench flags evaluations where issues predate the model release.
- **Position papers** (section 1.2) and "State-of-the-Art Claims Require State-of-the-Art Evidence" (arXiv:2605.17273) converge: single-number leaderboards no longer discriminate between the arms this user cares about. Per-(harness, model) numbers on the user's own repos are the only numbers that matter for routing.

### 4.2 Personal / private benchmark tooling: what exists

| Tool | What it does | Runs the user's CLIs as black boxes? | Scoring | Verdict for this project |
|---|---|---|---|---|
| **Harbor** (harbor-framework/harbor, Apache-2.0, 4.5k stars, 1,459 commits, Terminal-Bench authors) | Containerized task = `instruction.md` + `task.toml` + `environment/Dockerfile` + `tests/test.sh` + `solution/solve.sh`; verifier writes `/logs/verifier/reward.txt` (float) or `reward.json` (multi-metric); separate-verifier mode; multi-step tasks; network policies | **Yes**: built-in agents claude-code, codex, gemini-cli, copilot-cli, cursor-cli, opencode, aider, openhands, goose, qwen-coder, mini-swe-agent, ... | any script -> scalar reward; an LLM judge is just a test.sh that calls a model | **Use it as the private-benchmark runner.** It already solves "same task, N agents, containers, reward file". Gap: benchmark-oriented, not ledger-oriented; no per-user outcome store, no routing. |
| **Inspect AI** (UK AISI, open source) | Eval framework with sandboxes (Docker, k8s, Modal, ...); `sandbox_agent_bridge()` runs an agent inside a container behind a local proxy on :13131 for OpenAI/Anthropic/Google APIs so **every model call is captured** in the `.eval` log; explicit Claude Code and Codex CLI examples; tool-call approval policies | Yes, with full model-call interception | scorers (tests, model-graded, human) | Best *trace fidelity*; heavier. The proxy trick is the cleanest way to get token-level ledgers out of closed CLIs. |
| **promptfoo** | Declarative evals; coding-agent providers are SDK-level (Codex SDK, Claude Agent SDK, OpenCode SDK, Codex app-server); assertions `llm-rubric`, `cost`, `latency`, `trajectory:tool-used`, `trajectory:step-count`; OTLP tracing | Not the CLIs directly (SDKs only, per its own guide) | mixed | Good assertion vocabulary to copy; not the runner. |
| **Not Diamond custom router** | upload (prompt, per-candidate score) rows -> trained router in minutes to an hour | n/a (API models only) | your scores | Shows the data contract a learned router needs; cannot see local models or CLI harnesses. |
| **Langfuse / Braintrust / Arize Phoenix** | trace stores with datasets, experiments, scores | n/a | scores attached to traces/observations/sessions/dataset runs | Schema reference (section 6); Phoenix self-hosts. |
| **AgentCARD** (Auto-CAP/AgentCAP, Edinburgh + MSR, arXiv:2606.20629) | role-decomposed benchmark harness with unified API/self-hosted cost model, Pareto frontier, Shapley role-criticality | research code | accuracy + $/task | Closest thing to "which model in which role" tooling; academic. |
| Multi-agent desktop GUIs (Emdash, Superset, Crystal, Claude Squad, agent-of-empires, Cate; the "agentmaxxing" trend, Apr 2026) | run N CLIs in parallel worktrees, diff review, terminal management | yes | none; the human picks | The commodity layer. None learns, scores, or routes. |
| claude-code-router (musistudio) | local proxy that rewrites Claude Code's model per request type (default/background/reasoning/long-context/websearch) to any provider or Ollama | within Claude Code only | none | Proves "intercept the CLI's API calls" is practical; static rules only. |

**Nothing productized combines: black-box CLI harnesses + the user's own repos + execution-grounded scoring + a persistent per-user outcome store + a learned router.** Harbor + Inspect-style proxy capture + a local ledger is the assembly; the learning loop on top is the gap.


## 5. Workflow composition evidence

### 5.1 Does heterogeneous role separation beat a single strong agent?

Evidence is mixed and strongly conditional; the honest summary is "sometimes, and the LLM verifier is the weak link".

**For:**
- **AgentCARD / "Specialize Roles, Mix Deployments"** (Jiang et al., Edinburgh + Microsoft Research, arXiv:2606.20629, 28 May 2026): all 16 planner-executor assignments among 4 API models plus self-hosted models, across 5 domains (tool use, finance, medicine, coding, math). Heterogeneous teams "improve accuracy by up to 44% over cost-equivalent homogeneous teams" and match the strongest homogeneous team at **1.4x-12x lower per-task cost** via hybrid API/self-hosted deployment. Crucially, **direction matters: reversing the same pair can cut accuracy by 36%**, and the bottleneck role (planner vs executor) is domain-dependent, hence their Shapley-based role-criticality diagnostic.
- **TeamBench** (Kim et al., MIT Media Lab / Google, arXiv:2605.07073, 11 May 2026): enforced role separation in separate containers. Best mixed team = Google planner + Anthropic executor + OpenAI verifier; mixed-provider teams improve the cost-performance trade-off. "Teams benefit when single agents struggle, but hurt when single agents already perform well": the strongest model scored 37.8% Full Team vs 35.6% Solo, while weaker models gained +12 to +20 points from the team.
- **Anthropic multi-agent research post** (13 Jun 2025, vendor engineering blog): Opus 4 lead + Sonnet 4 subagents beat single Opus 4 by 90.2% on an internal breadth-first research eval; token usage alone explained 80% of variance; multi-agent is about 15x chat tokens; the post explicitly says **coding has too little parallelizable work and too much shared context for this pattern** to pay off.
- **Cross-model review, weak evidence:** SWR-Bench (Zeng et al., PKU, arXiv:2509.01494, Sep 2025) shows aggregation over 10 runs of *the same* Gemini-2.5-Flash lifts F1 from about 19% to 21.9% and recall by +119%, plateauing at n = 5-10, but **Self-Agg beat Multi-Agg (different models)**. Claims that cross-vendor review "catches 40-60% more issues" come only from vendor blogs (MindStudio, Zylos, Cursor Bugbot marketing numbers), not from a controlled study.

**Against / cautionary:**
- **TeamBench's verifier finding:** verifiers approved **49.4% of submissions that the deterministic grader rejected** (Wilson 95% CI [45.9, 52.9], n = 1,083), while rejecting under 19% of grader-passing work: an asymmetric rubber-stamp error. Removing the verifier *raised* mean partial score by 5.5 points in the fixed-model ablation. Strict role enforcement produced 3.6x more cases of the verifier trying to edit the executor's code.
- **Single agent wins under equal thinking budget** (arXiv:2604.02460, Apr 2026): on multi-hop reasoning with Qwen3 / DeepSeek-R1-Distill / Gemini 2.5, single agents "consistently match or outperform" multi-agent systems once reasoning tokens are equalized; the authors argue many reported MAS gains are unaccounted compute.
- **MAST, "Why Do Multi-Agent LLM Systems Fail?"** (Cemri, Pan, Yang et al., Berkeley, arXiv:2503.13657v3, Oct 2025; 7 frameworks, 1,600+ traces, kappa 0.88): failures split into system-design issues 43.8% (step repetition 15.7%, unaware of termination 12.4%, disobey task spec 11.8%), inter-agent misalignment 32.15% (reasoning-action mismatch 13.2%), and task verification 23.5% (incorrect verification 9.1%, no/incomplete verification 8.2%, premature termination 6.2%). Targeted fixes to role specs and adding objective verification gave +9.4% and +15.6% on ChatDev: modest.
- **LLM-as-judge reliability for code:** "Bias in the Loop" (Zhao, Esmaeili, Fard, UBC, arXiv:2604.16790, Apr 2026): 12 injected biases; small open judges swing 20-30 points with answer position; a GPT-class judge reaches 77-83% no-bias accuracy on CodeGen/CodeRepair/TestGen; mitigation = A/B order swapping + perturbation consistency checks. **AgentProp-Bench** (arXiv:2604.16706, Apr 2026): substring judging agrees with humans at kappa 0.049 (chance); a 3-LLM ensemble reaches kappa 0.432. Self-preference bias is documented (arXiv:2410.21819) but was *modest* relative to position and sentiment effects in the SE audit.

### 5.2 What this means for plan -> implement -> verify across vendors

1. **Verification must be execution-grounded first, LLM-judged second.** Tests, type checks, linters, build, and "did the user revert it" are the reward; an LLM verifier is an additional *signal* with a measured ~50% false-accept rate in the one controlled study. Use the LLM verifier to explain failures and to grade the non-testable part (style, intent), never as the gate.
2. **Heterogeneity helps most for weak or cheap executors.** The AgentCARD and TeamBench patterns that pay off are strong planner + cheap executor (including a local 24 GB model as executor) and different-vendor verifier on top of a cheap executor. On tasks where the best single agent already scores high, a chain mostly adds tokens and failure modes.
3. **Which vendor in which role is an empirical, domain-dependent fact** (AgentCARD: reversing a pair costs up to 36%). That is precisely something a personal ledger can learn and no public leaderboard reports.
4. **Cheap verifier / strong generator** holds for *mechanical* verification (tests are the cheapest and best verifier). For *LLM* verification the evidence favours same-model multi-sample aggregation (n about 5) with order swapping over a single cross-vendor pass.
5. **Budget accounting must be token-equalized** or the chain will look better than it is (arXiv:2604.02460). The ledger must record tokens per role so the router can compare a chain against a single agent at the same budget.


## 6. Ledger / trace standards

### 6.1 The landscape (verified Aug 2026)

- **OpenTelemetry GenAI semantic conventions**: moved to a dedicated repo `open-telemetry/semantic-conventions-genai` as of semconv v1.42.0 (12 Jun 2026); **every `gen_ai.*` attribute/span/metric is still "Development" stability** (multiple independent write-ups, Jul 2026; opentelemetry.io pages now redirect to the new repo). The model: an `invoke_agent` span (the agent run) containing `chat`/inference spans and `execute_tool` spans; `create_agent`; MCP conventions; attributes `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.response.model`, `gen_ai.agent.id/name`, `gen_ai.tool.name`, `gen_ai.conversation.id`, `gen_ai.usage.input_tokens/output_tokens`; content-capture events for input/output messages; metrics `gen_ai.client.token.usage`, `gen_ai.client.operation.duration`. The repo's `docs/gen-ai/gen-ai-agent-spans.md` (fetched 2026-08-21) defines `create_agent {name}` and `invoke_agent {name}` spans with required `gen_ai.operation.name` + `gen_ai.provider.name` (both Development stability), recommended `gen_ai.request.model`, `gen_ai.request.max_tokens`, `gen_ai.request.temperature`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.response.finish_reasons`, `server.address`; it also lists `plan` and `invoke_workflow` operation names and points to `execute_tool` for tool spans, and there is a separate evaluation-signal document. Names may still change between versions: store them, but key your own schema on your own stable IDs.
- **OpenInference** (Arize): span kinds LLM, CHAIN, TOOL, AGENT, RETRIEVER, EMBEDDING, RERANKER, GUARDRAIL, EVALUATOR, PROMPT; attributes `openinference.span.kind`, `llm.model_name`, `llm.token_count.{input,output,total}`, `input.value` / `output.value`, `tool.name`, `session.id`, `user.id`, `metadata`, `tag.tags`. Arize normalizes OTel GenAI to OpenInference at ingest; both ride OTLP so portability is preserved either way.
- **Langfuse**: Sessions -> Traces -> Observations (span / generation / event / agent / tool); **Scores** (numeric / categorical / boolean / text; `name`, `value`, `comment`, `configId` with min/max or allowed categories) attach to a trace, observation, session, or dataset run; OTel ingestion. This score model is the cleanest public precedent for "attach an outcome to an execution".
- **Braintrust**: root span carries input/output/final scores; LLM, tool, reasoning span types; every eval run is a row filterable by model/harness/tokens/score (vendor docs).
- **What the CLIs already emit:**
  - *Claude Code*: `CLAUDE_CODE_ENABLE_TELEMETRY=1` + OTLP -> metrics `claude_code.{session.count, token.usage, cost.usage, lines_of_code.count, commit.count, pull_request.count, active_time.total, code_edit_tool.decision}` and events `claude_code.{user_prompt, assistant_response, api_request, api_error, tool_result, tool_decision}` with `session.id`, `model`, `tool_name`, `success`, `duration_ms`, `cost_usd`; prompt/response content redacted unless `OTEL_LOG_USER_PROMPTS=1` / `OTEL_LOG_ASSISTANT_RESPONSES=1`; traces are beta (code.claude.com/docs/en/monitoring-usage). Local JSONL transcripts at `~/.claude/projects/<slug>/<session>.jsonl` (uuid/parentUuid chain, `cwd`, `gitBranch`, `message.usage`) are **undocumented and version-unstable** (simonw/claude-code-transcripts README; community write-ups).
  - *Codex CLI*: opt-in `[otel]` in `~/.codex/config.toml` (`exporter = otlp-http | otlp-grpc`, `log_user_prompt = false` by default, per-signal `/v1/logs|metrics|traces` paths); **`codex exec` emits no OTel metrics and `codex mcp-server` none at all** (openai/codex issue #12913). Rollouts at `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (`session_meta`, `event_msg`, `response_item`, `turn_context`, `compacted`), which can grow to 0.7-2 GB (issue #24948).
  - *Gemini CLI*: OTel-native; `telemetry.{enabled, target, otlpEndpoint, otlpProtocol, outfile, logPrompts}`; events `gemini_cli.{user_prompt, tool_call, api_request, api_response, api_error, file_operation, agent.start/finish}`; metrics `gemini_cli.{token.usage, tool.call.count, ...}` plus `gen_ai.client.token.usage` / `gen_ai.client.operation.duration`: the most standards-aligned of the four.
  - *Copilot CLI*: `-p/--prompt`, `-s` quiet, `--no-ask-user`, `--model=`, `--allow-tool/--deny-tool`; the `--headless --stdio` JSON-RPC interface was removed without deprecation (github/copilot-cli issue #1606). Treat its programmatic surface as unstable; no OTel support found.

### 6.2 Schema recommendation

Follow the **OTel GenAI span model for the execution layer** (so any collector/backend can ingest it) and **Langfuse's score model for outcomes**, but own a thin, stable ledger table keyed on your own `run_id` that references span IDs. Do not make the router read raw spans. See section 9 for the concrete schema.


## 7. Novelty assessment and hero capabilities

### 7.1 Commodity (do not pitch as novel)

- Multi-CLI launcher with worktrees, diff review, terminal panes (Emdash, Superset, Crystal, Claude Squad, agent-of-empires, Cate; all 2025-26).
- Per-request model proxying inside one CLI by static rules (claude-code-router; OpenRouter auto).
- Token/cost dashboards (ccusage, SigNoz/Grafana Codex integrations, Claude Code OTel).
- Prompt-embedding routers trained on public preference data (RouteLLM et al.).
- Running public benchmarks locally (Harbor, Inspect).

### 7.2 Genuinely novel and defensible (no shipped product or paper does all of it)

1. **The arm is (harness, model, config, workflow), and the prior comes from the user's own repos.** Every router in the literature routes models; every GUI lets the human pick harnesses. Nobody routes across Claude Code / Codex / Gemini CLI / Copilot / local models on the basis of *per-repo, execution-verified* outcomes. The literature now supplies the justification (harness effect 20+ pts; additive model+scaffold IRT) and the method (warm-started Thompson sampling; DimensionBest priors; kNN memory).
2. **Execution-grounded personal reward at near-zero marginal cost.** Because the user already runs tests, builds and commits, the ledger can harvest reward signals nobody else has: tests pass after the agent, lint/type-check delta, "was this diff reverted/rewritten within 7 days", "did the user re-prompt another agent on the same task". This is the Not Diamond training data contract, but collected passively and privately.
3. **Duels as the core data-collection primitive.** Running two arms on the same task in two worktrees and letting the user pick (or letting tests pick) produces a pairwise label that is orders of magnitude more informative than a thumbs-up, and the Bradley-Terry / dueling-bandit math for it is mature. No competitor frames parallel runs as labelled experiments; they frame them as "agentmaxxing".
4. **Quota- and latency-aware routing under subscriptions.** Every paper prices cost in dollars per token; this user's marginal dollar cost is ~0 until a 5-hour/weekly window is exhausted, then infinite. Routing that paces quota (ParetoBandit-style budget pacing, but over Anthropic's 5h/weekly windows, Codex/Gemini/Copilot limits, and a free local GPU) is unexplored and directly valuable.

### 7.3 Three hero capabilities (concrete, skeptical)

**Hero 1: "Your own leaderboard."** A per-repo table: rows = arms, columns = task domains, cells = Bayesian pass-rate with credible intervals, cost-per-success in quota-hours, median wall-clock, all from the user's ledger, with the public prior shown as a ghost bar so the user can *see* where their data disagrees with the leaderboard.
- Minimum data/loop: a `runs` table with `arm`, `task features`, `outcome.tests_passed`, `outcome.kept_after_7d`, tokens and duration; ~30 runs per repo before intervals are narrower than the public prior. Harbor for replayable tasks; passive capture for everything else.
- Why a first user believes it: it contradicts the public leaderboard on their code within two weeks (e.g. Codex leads Terminal-Bench but Claude Code wins on their TypeScript monorepo). The Agent Psychometrics result says model/scaffold effects generalize across tasks, so even sparse cells are informative.
- Skeptic's note: with 5 tasks/week most cells stay empty for months. The hierarchical pooling (arm family, domain, global) must be visible in the UI or the table looks broken.

**Hero 2: "Duel mode" with learned payoff.** One click runs the task on two arms in two worktrees; tests (or the user) pick the winner; the loser is discarded; the ledger records the pairwise outcome and the router updates. The system *proposes* duels where its posterior is most uncertain (active learning), and never proposes one when quota is tight.
- Minimum data/loop: Bradley-Terry strengths per (arm, domain bucket) updated online; choose duel pairs by maximizing expected information gain (largest posterior variance on the top-2 arms for this context). Ten duels is enough to reorder two arms with 80% confidence if they actually differ by 20 points.
- Why a first user believes it: they watch the router's recommendation change after three duels on their repo.
- Skeptic's note: doubles cost on duel tasks; only worth it on tasks with a mechanical verifier, and only while posterior uncertainty is high (the TeamBench result says LLM-judged duels are unreliable).

**Hero 3: "Chains with receipts."** Plan-with-X / implement-with-Y / verify-with-Z as first-class arms, where the *verify* step is tests + type-check + lint first and an LLM review second, and the chain is charged its full token bill against a single-agent baseline in the ledger. The router learns, per domain, whether a chain beats the best single agent *at equal budget*, and which vendor belongs in which role (AgentCARD: direction matters by up to 36%).
- Minimum data/loop: per-role spans with token counts (OTel `plan` / `invoke_agent` / `execute_tool` spans), an outcome score on the chain as a whole, and a Shapley-lite per-role credit (leave-one-role-out ablation, scheduled on duel budget).
- Why a first user believes it: it tells them "on this repo, Gemini-plan + local-Qwen-implement + tests reaches 80% of Claude Code's pass rate at zero quota", with the numbers.
- Skeptic's note: evidence says chains help weak/cheap executors most and hurt when the single agent is strong; the UI must show chains losing, too, or it is marketing.


## 8. What to build first: the learning loop

**Algorithm.** Beta-Bernoulli Thompson sampling per (arm, context-bucket) with hierarchical shrinkage and exponential forgetting. Pseudocode:

```
for each new task t:
    x = featurize(t)                       # section 3.2, ~15 features, bucketed
    eligible = [a for a in arms if hard_ok(a, x, quota, risk)]
    for a in eligible:
        alpha, beta = posterior(a, bucket(x))   # shrunk toward (a, domain), (family, domain), global
        p = sample Beta(alpha, beta)
        u[a] = p - lambda_cost * expected_quota_cost(a, x) - lambda_lat * expected_latency(a, x)
    if mode == "shadow": act = rule(x); log(argmax u)
    else: act = argmax u
    run(act); r = reward(t)                # below
    update counts for (act, bucket(x)) with decay half-life 8 weeks
    if duel_budget and uncertainty(top2(u)) > tau: schedule duel(top2)
```

Switch from shadow to live when, over the last 50 outcomes, the bandit's counterfactual choice on matched contexts and duels is not worse than the rule (one-sided binomial test at 0.2 is fine; this is a personal tool). Upgrade to LinTS over the raw feature vector after ~500 outcomes, warm-started from the bucket posteriors.

**Features (context).** domain (10-way), language, repo-scale bucket, structural-complexity bucket, scope-estimate bucket, test-harness-present-and-green, needs-browser/vision/network, risk class, prompt entropy bucket, plus per-arm state (quota remaining in current window, recent p95 latency, local GPU busy).

**Arms.** Start with 6: Claude Code, Codex CLI, Gemini CLI, Copilot CLI, local (best 24 GB model: community guides in 2026 put Qwen3-Coder-30B-A3B / Qwen 3.x 27-32B at Q4 as the default, Devstral-2 22B at 52.3% SWE-bench Verified per its vendor), and one chain (plan: strongest available -> implement: local -> verify: tests + cross-vendor review). Add chains only after Hero 1 shows where the single agents are weak.

**Reward definition (scalar in [0,1], computed automatically, human-overridable).**

```
r = 1.0 * tests_passed_after and not tests_passed_before_regressed
  + 0.0 if no test harness, else use weaker signals:
r = 0.6 * build_and_typecheck_ok + 0.2 * lint_delta_nonnegative + 0.2 * diff_kept_after_7d
r -= 0.5 if user re-ran the same task on another arm within 24h   # implicit reject
r  = user_override if the user explicitly graded (0 / 0.5 / 1)
```
Record each component separately; the scalar is a view. The `kept_after_7d` and `re-run elsewhere` components are delayed rewards; apply them as posterior corrections when they arrive.

**Cold-start strategy.**
1. Hand-written rules as pseudo-counts (e.g. Beta(6,2) for the user's current favourite per domain, Beta(3,3) for unknowns). Total prior weight per cell about 8 observations so 8-10 real outcomes dominate.
2. Optional one-time probe: run a 10-task Harbor suite drawn from the user's own repos (tasks with existing tests; use `solution/` = the user's real commit) across all arms. This is the OrcaRouter "full-information warm start" and is the single most valuable hour of compute in the project.
3. Hierarchical shrinkage so new repos and new arms inherit.
4. Shadow mode for the first 50 outcomes, duels targeted at the largest posterior variance.

**Non-stationarity.** Exponential decay of counts (half-life ~8 weeks); when a vendor ships a new model, fork the arm and seed it from its predecessor's posterior at half weight.


## 9. Proposed minimal ledger schema

Design rule: OTel GenAI spans for raw execution (portable, ingestible by Phoenix/Langfuse/Jaeger), Langfuse-style `scores` for outcomes, and a thin router-facing `runs` table that is the only thing the learner reads. SQLite is sufficient at this volume.

```sql
-- one row per routed execution (single agent or whole chain)
CREATE TABLE runs (
  run_id        TEXT PRIMARY KEY,          -- ULID
  parent_run_id TEXT,                      -- chain -> child role runs
  role          TEXT,                      -- NULL | plan | implement | verify | review
  started_at    TEXT, ended_at TEXT,
  repo_id       TEXT, git_head_before TEXT, git_head_after TEXT, worktree TEXT,
  task_text     TEXT,                      -- or hash + pointer if privacy-sensitive
  task_features JSON,                      -- the section 3.2 vector, frozen at decision time
  arm_id        TEXT,                      -- FK arms
  policy_version TEXT, policy_mode TEXT,   -- 'rule' | 'shadow' | 'live'
  chosen_by_policy INTEGER, policy_counterfactual TEXT,  -- what the bandit would have chosen
  posterior_snapshot JSON,                 -- alpha/beta per eligible arm at decision time (for offline replay)
  trace_id      TEXT,                      -- OTel trace id for spans
  input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
  quota_window TEXT, quota_cost REAL,      -- e.g. 'anthropic-5h', fraction of window consumed
  wall_ms INTEGER, tool_calls INTEGER, turns INTEGER,
  exit_status   TEXT                       -- ok | error | timeout | user_abort
);

CREATE TABLE arms (
  arm_id TEXT PRIMARY KEY,
  harness TEXT, harness_version TEXT,      -- claude-code 2.x, codex 0.y, gemini-cli, copilot-cli, local-ollama, chain
  model TEXT, model_family TEXT,
  config JSON,                             -- permissions mode, max turns, system prompt hash, tools
  workflow JSON,                           -- for chains: ordered roles -> arm_ids
  retired_at TEXT
);

-- Langfuse-style outcome scores; many per run; delayed scores allowed
CREATE TABLE scores (
  score_id TEXT PRIMARY KEY, run_id TEXT NOT NULL,
  name TEXT,          -- tests_before, tests_after, build_ok, typecheck_ok, lint_delta, kept_after_7d,
                      -- rerun_elsewhere_24h, user_grade, llm_review_grade, duel_result
  value REAL, data_type TEXT,   -- numeric | boolean | categorical
  source TEXT,        -- verifier | git-watch | user | llm-judge:<model> | duel
  observed_at TEXT, comment TEXT
);

-- pairwise labels from duels (the most informative signal)
CREATE TABLE duels (
  duel_id TEXT PRIMARY KEY, task_hash TEXT,
  run_a TEXT, run_b TEXT, winner TEXT,     -- 'a' | 'b' | 'tie'
  decided_by TEXT,                         -- tests | user | llm-judge
  decided_at TEXT
);

-- raw OTel spans (OTLP JSON) keyed by trace_id; kept for audit/replay, never read by the router
CREATE TABLE spans (
  trace_id TEXT, span_id TEXT, parent_span_id TEXT,
  name TEXT,                               -- invoke_agent | chat | execute_tool | plan | invoke_workflow
  attributes JSON,                         -- gen_ai.* as emitted; plus openinference.span.kind if mapped
  start_ns INTEGER, end_ns INTEGER, status TEXT,
  PRIMARY KEY (trace_id, span_id)
);

-- quota observations per provider window, for pacing
CREATE TABLE quota (
  provider TEXT, window TEXT, observed_at TEXT,
  used_fraction REAL, resets_at TEXT, source TEXT   -- cli-status | headers | estimate
);
```

Ingestion paths: Claude Code and Gemini CLI via OTLP to a local collector (both export tokens, tool results, duration; prompt content opt-in); Codex via `[otel]` when interactive and via rollout JSONL parsing for `codex exec` until issue #12913 is fixed; Copilot CLI via stdout capture only; local models via your own client instrumentation. For the highest-fidelity path (every model call, every token, regardless of CLI), run the CLI inside an Inspect-style sandbox behind a local API proxy.

Export: the `runs` + `scores` tables map 1:1 onto Langfuse traces + scores and onto Harbor `reward.json`, so the user's ledger can be replayed as a benchmark or shipped to any backend without re-instrumentation.


## 10. What I could not reach, and where the evidence is thin

- **EvoRoute** (arXiv:2601.02695): method and headline claims (up to 80% cost, 70% latency reduction) extracted from the PDF text; per-benchmark accuracy tables not extracted.
- **TeamBench** and **AgentCARD**: numbers above come from pypdf text extraction of the abstracts, intro and result prose; I did not verify every table cell against the figures.
- **RouteLLM**: only the abstract was read this session; router architectures and per-benchmark savings are from the abstract and memory of the paper, not re-verified.
- **OTel GenAI**: the new repo's agent-span doc was fetched; the execute_tool and evaluation docs were not. Stability badges for those are assumed "Development" based on the agent-span doc and multiple July 2026 write-ups.
- **Terminal-Bench 2.0 leaderboard**: fetched live, but ranks for Claude Code / Gemini CLI were reported by the fetch tool without their exact scores.
- **OSWorld / WebArena 2026 SOTA**: blog and vendor numbers only; official leaderboards not fetched.
- **Cross-vendor code review effectiveness**: only vendor blogs claim 40-60% more issues caught; the one academic study (SWR-Bench) found same-model aggregation beat cross-model aggregation. Treat cross-vendor review as unproven.
- **Martian**: no public method paper; all claims are press releases.
- **Copilot CLI**: no OTel or stable programmatic interface found; I did not test the CLI.
- **Subscription quota observability**: Anthropic's Rate Limits API (Apr 2026) covers API orgs, not consumer Max/Pro windows; how to read the 5h/weekly window programmatically was not verified beyond ccusage-style estimation.
- Stopped at saturation on routing and composition (new searches returned the same 2026 papers); the named open gaps are the quota API and the OTel tool/eval docs.


## 11. Sources

Routing
- RouteLLM, Ong et al., arXiv:2406.18665 (Jun 2024): https://arxiv.org/abs/2406.18665
- FrugalGPT, Chen, Zaharia, Zou, arXiv:2305.05176 (May 2023): https://arxiv.org/abs/2305.05176
- Hybrid LLM, Ding et al., ICLR 2024: https://openreview.net/forum?id=02f3mUtqnM
- Agent-as-a-Router / ACRouter, Zhou et al., arXiv:2606.22902 (26 Jun 2026): https://arxiv.org/html/2606.22902 ; code https://github.com/LanceZPF/agent-as-a-router
- EvoRoute, Zhang et al., arXiv:2601.02695 (7 Jan 2026): https://arxiv.org/pdf/2601.02695
- BaRP, Wei et al., arXiv:2510.07429 (Oct 2025): https://arxiv.org/pdf/2510.07429
- OrcaRouter, Continuum AI, arXiv:2605.30736 (29 May 2026): https://arxiv.org/pdf/2605.30736
- RouterArena, ICLR 2026, arXiv:2510.00202: https://arxiv.org/html/2510.00202v3 ; https://github.com/RouteWorks/RouterArena
- Correlation-Aware Contextual Bandits for LLM Routing, arXiv:2607.09015 (Jul 2026): https://arxiv.org/html/2607.09015v1
- ParetoBandit, arXiv:2604.00136 (Apr 2026): https://arxiv.org/pdf/2604.00136
- Online Multi-LLM Selection via Contextual Bandits, arXiv:2506.17670: https://arxiv.org/abs/2506.17670
- Dynamic Model Routing and Cascading survey, arXiv:2603.04445: https://arxiv.org/pdf/2603.04445
- OpenRouter Auto Router help page: https://openrouter.zendesk.com/hc/en-us/articles/47463293706395-What-is-the-Auto-Router-and-how-does-it-choose-a-model
- Not Diamond custom router training docs: https://docs.notdiamond.ai/docs/router-training-quickstart
- Martian press release (Nov 2023): https://finance.yahoo.com/news/martian-invents-model-router-beats-190000381.html
- claude-code-router: https://github.com/musistudio/claude-code-router

Harness effect
- Position: Coding Benchmarks Are Misaligned with Agentic SE, Gorinova et al. (Tessl), arXiv:2606.17799 (Jun 2026): https://arxiv.org/html/2606.17799v1
- Stop Comparing LLM Agents Without Disclosing the Harness, arXiv:2605.23950 (May 2026): https://arxiv.org/pdf/2605.23950
- Agentic Harness Engineering, arXiv:2604.25850 (Apr 2026): https://arxiv.org/abs/2604.25850 ; https://github.com/china-qijizhifeng/agentic-harness-engineering
- Terminal-Bench 2.0 leaderboard (fetched 2026-08-21): https://www.tbench.ai/leaderboard/terminal-bench/2.0

Bandits / cold start
- Tr-LinUCB, arXiv:2202.11735: https://arxiv.org/abs/2202.11735
- warmPref-PS, arXiv:2406.09574 (rev. May 2025): https://arxiv.org/abs/2406.09574
- Hierarchical Contextual Uplift Bandits, arXiv:2601.14333: https://arxiv.org/html/2601.14333
- Contextual Bandits with Sparse Data, arXiv:2105.02873: https://arxiv.org/pdf/2105.02873
- BayesCNS, arXiv:2410.02126: https://arxiv.org/pdf/2410.02126
- Dueling bandits survey (JMLR 2021): https://dl.acm.org/doi/10.5555/3546258.3546265

Task featurization / difficulty
- What Makes Software Issue Resolution Tasks Difficult for Agents?, Al-Haque and Johnson, arXiv:2608.18280 (18 Aug 2026): https://arxiv.org/html/2608.18280
- Agent Psychometrics, Ge et al., arXiv:2604.00594v2 (Jul 2026): https://arxiv.org/html/2604.00594
- Predicting Task Difficulty Without Rollouts, Krsteski and Meyer, arXiv:2608.05797 (6 Aug 2026): https://arxiv.org/html/2608.05797
- SWE-Bench-CL, arXiv:2507.00014: https://arxiv.org/pdf/2507.00014

Evaluation / private benchmarks
- Harbor: https://github.com/harbor-framework/harbor ; task structure https://www.harborframework.com/docs/tasks
- Terminal-Bench 2.0 announcement: https://www.tbench.ai/news/announcement-2-0
- Inspect AI agent bridge: https://inspect.aisi.org.uk/agent-bridge.html
- promptfoo, Evaluate Coding Agents: https://www.promptfoo.dev/docs/guides/evaluate-coding-agents/
- SWE-bench leaderboards (incl. Bash Only): https://www.swebench.com/ ; mini-SWE-agent https://github.com/swe-agent/mini-swe-agent
- SWE-bench Pro public board (Scale): https://labs.scale.com/leaderboard/swe_bench_pro_public
- SWE-rebench: https://swe-rebench.com/ ; paper https://arxiv.org/pdf/2505.20411
- LiveCodeBench: https://livecodebench.github.io/
- SOTA claims need SOTA evidence, arXiv:2605.17273: https://arxiv.org/pdf/2605.17273
- Multi-agent desktop apps roundup (vendor/blog): https://nimbalyst.com/blog/best-multi-agent-desktop-apps-claude-code-codex-2026/ ; https://github.com/bradAGI/awesome-cli-coding-agents

Composition / verification
- AgentCARD, Specialize Roles, Mix Deployments, Jiang et al., arXiv:2606.20629 (28 May 2026): https://arxiv.org/pdf/2606.20629 ; code https://github.com/Auto-CAP/AgentCAP
- TeamBench, Kim et al., arXiv:2605.07073 (11 May 2026): https://arxiv.org/pdf/2605.07073
- Anthropic, How we built our multi-agent research system (13 Jun 2025): https://www.anthropic.com/engineering/multi-agent-research-system
- Anthropic, Building effective agents: https://www.anthropic.com/engineering/building-effective-agents
- Why Do Multi-Agent LLM Systems Fail? (MAST), Cemri et al., arXiv:2503.13657v3 (Oct 2025): https://arxiv.org/html/2503.13657
- Single-Agent LLMs Outperform MAS under Equal Thinking Budgets, arXiv:2604.02460 (Apr 2026): https://arxiv.org/abs/2604.02460
- SWR-Bench / Multi-Review, Zeng et al., arXiv:2509.01494 (Sep 2025): https://arxiv.org/html/2509.01494v1
- Bias in the Loop: Auditing LLM-as-a-Judge for SE, Zhao et al., arXiv:2604.16790 (Apr 2026): https://arxiv.org/html/2604.16790v1
- AgentProp-Bench, arXiv:2604.16706 (Apr 2026): https://arxiv.org/abs/2604.16706
- Self-Preference Bias in LLM-as-a-Judge, arXiv:2410.21819: https://arxiv.org/pdf/2410.21819
- Mixture-of-Models N-way deliberation, arXiv:2601.16863: https://arxiv.org/abs/2601.16863

Ledger / telemetry
- OTel GenAI semantic conventions repo: https://github.com/open-telemetry/semantic-conventions-genai ; agent spans doc https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-agent-spans.md
- OTel GenAI stability write-up (Jul 2026, blog): https://dev.to/azena-ai/opentelemetrys-genai-semantic-conventions-are-not-stable-yet-heres-what-actually-shipped-in-2026-3mke
- OpenInference semantic conventions (Arize docs): https://arize.com/docs/ax/concepts/otel-openinference/semantic-conventions
- Langfuse data model: https://langfuse.com/docs/observability/data-model ; scores https://langfuse.com/docs/evaluation/evaluation-methods/custom-scores
- Braintrust, How to read a trace: https://www.braintrust.dev/foundations/how-to-read-a-trace
- Claude Code monitoring (OTel): https://code.claude.com/docs/en/monitoring-usage
- Claude Code transcripts tooling: https://github.com/simonw/claude-code-transcripts
- Codex CLI OTel gaps: https://github.com/openai/codex/issues/12913 ; rollout size issue https://github.com/openai/codex/issues/24948
- Gemini CLI telemetry: https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/telemetry.md
- Copilot CLI programmatic reference: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference ; headless removal issue https://github.com/github/copilot-cli/issues/1606

Local models (community guides, not primary)
- https://blog.kilo.ai/p/the-best-local-coding-models-for ; https://localaimaster.com/vram/best-coding-llm-24gb-vram
