-- Verdant Schema Migration v12 - Document search and memory history
--
-- Release R1 of docs/specs/2026-11-23-local-harness-restructure.md.

-- Earlier versions of a memory block, so a compaction or an edit by the model
-- can be undone. A block is rewritten in place, so without this a fact the
-- model dropped would be gone for good.
CREATE TABLE IF NOT EXISTS memory_block_history (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    scope       TEXT NOT NULL,
    label       TEXT NOT NULL,
    content     TEXT NOT NULL,
    -- compacted | replaced
    reason      TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_block_history ON memory_block_history(scope, label, id DESC);

-- A document the app has read: a project file or a file attached in a chat.
-- Keyed by the stored object, because each upload is its own object.
--
-- `owner` is the project id for a project file and the session id for a chat
-- attachment. It is not a foreign key because it can point at either table;
-- the delete commands remove a document with its owner.
CREATE TABLE IF NOT EXISTS documents (
    object_id    TEXT PRIMARY KEY,
    owner        TEXT NOT NULL,
    name         TEXT NOT NULL,
    -- reading | ready | failed
    status       TEXT NOT NULL,
    error        TEXT,
    pages        INTEGER NOT NULL DEFAULT 0,
    chars        INTEGER NOT NULL DEFAULT 0,
    chunks       INTEGER NOT NULL DEFAULT 0,
    embed_model  TEXT,
    -- The extracted text, so a short document can still be sent whole.
    text         TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner);

-- The pieces a document is cut into, each with its embedding: 1024 little-
-- endian f32 values for qwen3-embedding:0.6b. Searched by brute-force cosine
-- similarity, which is fast enough for the thousands of chunks one project
-- holds and needs no extension.
CREATE TABLE IF NOT EXISTS doc_chunks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    object_id  TEXT NOT NULL REFERENCES documents(object_id) ON DELETE CASCADE,
    idx        INTEGER NOT NULL,
    -- 1-based page for a PDF, sheet number for a workbook, 0 when the format
    -- has no pages.
    page       INTEGER NOT NULL DEFAULT 0,
    text       TEXT NOT NULL,
    embedding  BLOB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doc_chunks_object ON doc_chunks(object_id, idx);
