-- Anukri Schema Migration v17 - drafts, with every version kept
--
-- T7.10 of docs/specs/2026-11-23-local-harness-restructure.md, designed in
-- docs/superpowers/specs/2026-12-21-drafts-design.md.
--
-- A draft is a longer thing the model makes for the person (a report, a
-- procedure, a page, a script) that they keep and improve. Every change is a
-- new version; a version is never changed or deleted by the model.
--
-- A draft outlives the chat that made it: the person decided on 2026-12-21
-- that cleaning up old chats must not lose the result. So the chat and the
-- project are kept as history only (SET NULL), and which chats use a draft is
-- its own table, whose rows go with the chat.

CREATE TABLE IF NOT EXISTS drafts (
    id                TEXT PRIMARY KEY,
    origin_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
    -- document | code
    kind              TEXT NOT NULL,
    title             TEXT NOT NULL,
    -- code only: html, python, ...
    language          TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS draft_versions (
    id          TEXT PRIMARY KEY,
    draft_id    TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    n           INTEGER NOT NULL,
    content     TEXT NOT NULL,
    -- one line: what this version changed
    change      TEXT NOT NULL,
    -- model | you
    made_by     TEXT NOT NULL,
    -- the chat that wrote this version
    session_id  TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    -- the answer whose run wrote it
    message_id  TEXT,
    -- JSON: the sources the run had, for the saved Sources list
    sources     TEXT,
    created_at  TEXT NOT NULL,
    UNIQUE (draft_id, n)
);

CREATE TABLE IF NOT EXISTS draft_links (
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    draft_id    TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (session_id, draft_id)
);

CREATE INDEX IF NOT EXISTS idx_draft_versions_draft ON draft_versions(draft_id, n);
CREATE INDEX IF NOT EXISTS idx_draft_links_draft ON draft_links(draft_id);
