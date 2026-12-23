-- Anukri Schema Migration v19 - workspaces that keep to themselves, and what
-- the app learned from a chat
--
-- T8.2: 1 means nothing goes in or out: the workspace has its own notes about
-- the person and its own part of the graph. 0 shares both, as before.
ALTER TABLE projects ADD COLUMN isolated INTEGER NOT NULL DEFAULT 0;

-- T8.1: the notes the app saved by itself after this answer, as JSON, so they
-- can be shown under it and taken back. NULL means nothing was saved.
ALTER TABLE runs ADD COLUMN learned TEXT;

-- T8.6: the start of a long chat, in short, for when it no longer fits.
-- `covers` is how many messages it stands for, and `hash` is of those very
-- messages: another branch of the chat, or an edited one, does not match.
CREATE TABLE IF NOT EXISTS chat_recaps (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    covers     INTEGER NOT NULL,
    hash       TEXT NOT NULL,
    content    TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (session_id, hash)
);

-- Projects deleted before now left their graph behind, tied to nothing. Those
-- ideas were always shown in the global graph, so that is where they go.
UPDATE graph_nodes SET project_id = NULL WHERE project_id NOT IN (SELECT id FROM projects);
UPDATE graph_edges SET project_id = NULL WHERE project_id NOT IN (SELECT id FROM projects);
