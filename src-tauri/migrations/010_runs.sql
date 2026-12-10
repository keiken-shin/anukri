-- Verdant Schema Migration v10 — Runs, steps, and a workspace root
--
-- Phase 1 of docs/specs/2026-11-23-local-harness-restructure.md.
-- The agent loop moves out of React and into Rust, so the loop needs somewhere
-- to record what it did. It also needs a directory it is allowed to look at.

-- A project is now also a place on disk. NULL means "no workspace", and in that
-- case the file tools are not offered to the model at all.
ALTER TABLE projects ADD COLUMN workspace_root TEXT;

-- One row per agent run. A run is one user turn and every model call and tool
-- call it caused.
CREATE TABLE IF NOT EXISTS runs (
    id            TEXT PRIMARY KEY,
    session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    model_id      TEXT NOT NULL,
    -- running | done | cancelled | failed | capped
    status        TEXT NOT NULL,
    step_cap      INTEGER NOT NULL,
    steps_used    INTEGER NOT NULL DEFAULT 0,
    error         TEXT,
    started_at    TEXT NOT NULL,
    ended_at      TEXT
);

-- One row per step inside a run. A model call is a step and so is a tool call.
-- This is what makes "it looped forever" or "it stopped at the cap" visible
-- after the fact instead of a guess.
CREATE TABLE IF NOT EXISTS steps (
    id            TEXT PRIMARY KEY,
    run_id        TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    idx           INTEGER NOT NULL,
    -- model | tool
    kind          TEXT NOT NULL,
    tool_name     TEXT,
    -- ok | error | cancelled
    status        TEXT NOT NULL,
    detail        TEXT,
    prompt_tokens INTEGER,
    eval_tokens   INTEGER,
    -- Ollama's done_reason. "length" means the answer was cut off, which the
    -- Phase 0 gate proved can look exactly like an empty answer. It is recorded
    -- so that failure is never silent again.
    done_reason   TEXT,
    started_at    TEXT NOT NULL,
    ended_at      TEXT
);

-- Structural events only: run started, step started, tool call, tool result,
-- step finished, run finished. Token deltas are streamed to the webview but
-- never stored, because a single run would otherwise write thousands of rows
-- and the final text already lives in `messages`.
CREATE TABLE IF NOT EXISTS run_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    seq         INTEGER NOT NULL,
    kind        TEXT NOT NULL,
    payload     TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runs_session ON runs(session_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_steps_run ON steps(run_id, idx ASC);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, seq ASC);
