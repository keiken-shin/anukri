-- Verdant Schema Migration v11 — Memory blocks and token calibration
--
-- Phase 2 of docs/specs/2026-11-23-local-harness-restructure.md.

-- Memory blocks (decision D3).
--
-- The `memories` table is an ever-growing list that nothing ever read into a
-- prompt. A block is the opposite: a small, fixed slot with a hard character
-- cap that is ALWAYS in the prompt, and that the agent edits in place.
-- Bounded by construction, so it can never quietly eat the context window.
--
-- `scope` is the project id, or '' for blocks that apply everywhere. An empty
-- string rather than NULL, because SQLite treats NULLs as distinct in a UNIQUE
-- index, which would allow duplicate global blocks with the same label.
CREATE TABLE IF NOT EXISTS memory_blocks (
    id          TEXT PRIMARY KEY,
    scope       TEXT NOT NULL DEFAULT '',
    -- persona | user_facts | task_state
    label       TEXT NOT NULL,
    content     TEXT NOT NULL DEFAULT '',
    char_cap    INTEGER NOT NULL,
    updated_at  TEXT NOT NULL,
    UNIQUE(scope, label)
);

CREATE INDEX IF NOT EXISTS idx_memory_blocks_scope ON memory_blocks(scope);

-- Measured characters per token, per model (decision D2).
--
-- The Phase 0 gate measured 3.22 for qwen3.8:27b, against the app's old guess
-- of 4, which under-counts tokens by about 24% in the direction that overflows
-- the window. Rather than hard-code one number for every model, each model's
-- ratio is corrected from the `prompt_eval_count` Ollama returns after every
-- call, so the estimate gets better the more the model is used.
CREATE TABLE IF NOT EXISTS model_calibration (
    model_id         TEXT PRIMARY KEY,
    chars_per_token  REAL NOT NULL,
    samples          INTEGER NOT NULL DEFAULT 0,
    updated_at       TEXT NOT NULL
);

-- What the assembler decided, per run: which sources went in, what each cost,
-- and what was dropped. Stored so a bad answer can be traced back to a prompt
-- that was missing something, instead of guessed at.
CREATE TABLE IF NOT EXISTS context_reports (
    run_id         TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    budget_tokens  INTEGER NOT NULL,
    used_tokens    INTEGER NOT NULL,
    -- The whole report as JSON, exactly what the UI was sent, so a reload can
    -- show it again without rebuilding anything.
    report         TEXT NOT NULL,
    created_at     TEXT NOT NULL
);
