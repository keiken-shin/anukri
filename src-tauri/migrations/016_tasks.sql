-- Anukri Schema Migration v16 - the task list the harness owns
--
-- Phase 5, T5.2 of docs/specs/2026-11-23-local-harness-restructure.md.
--
-- Principle P4: "The harness plans. The model does one small step." A plan
-- that lives only in the model's reply is lost the moment the context is
-- trimmed, and a 27B model re-invents it differently each time. So the plan
-- lives here, the model is shown it every step, and the person can edit it.
--
-- One list per chat. `idx` is the order a person reads them in, not a
-- priority. A task is never deleted by the model: it is marked `dropped`, so
-- a plan that was abandoned still says so.

CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    idx         INTEGER NOT NULL,
    text        TEXT NOT NULL,
    -- todo | doing | done | dropped
    status      TEXT NOT NULL DEFAULT 'todo',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_session ON tasks(session_id, idx ASC);
