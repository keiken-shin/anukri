-- Anukri Schema Migration v22 - what a chat found out, and what it has read
--
-- T11.32. The pages of a long document do not all fit in front of the model.
-- What they say is written down here before they are taken away, one finding a
-- row. Rows are only added: a list that a model writes new each time loses
-- things. `run_id` is the answer whose pages a note is about, so another
-- version of that answer does not see it.
CREATE TABLE IF NOT EXISTS work_notes (
    id            TEXT PRIMARY KEY,
    session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    run_id        TEXT,
    text          TEXT NOT NULL,
    -- model | you
    made_by       TEXT NOT NULL DEFAULT 'model',
    -- The last message it was taken from, which is where the chat shows it.
    after_message TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_notes_session ON work_notes(session_id);

-- Which pages the model was given. The app writes this itself from the calls,
-- so it cannot be wrong.
CREATE TABLE IF NOT EXISTS work_reads (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    run_id     TEXT NOT NULL,
    name       TEXT NOT NULL,
    -- page | part | file | link
    unit       TEXT NOT NULL,
    number     INTEGER NOT NULL,
    total      INTEGER NOT NULL,
    PRIMARY KEY (session_id, run_id, name, number)
);

-- 1: what this step says is in the work notes, so it is not sent again.
ALTER TABLE messages ADD COLUMN noted INTEGER NOT NULL DEFAULT 0;
