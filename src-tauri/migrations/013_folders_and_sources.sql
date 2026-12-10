-- Verdant Schema Migration v13 - Linked folders and checked sources
--
-- R1.24 and R1.25 of docs/specs/2026-11-23-local-harness-restructure.md.

-- A document read from the project's linked folder (projects.workspace_root)
-- rather than uploaded. `path` is relative to that folder, with forward
-- slashes. `mtime` and `size` tell a sync whether the file changed since it
-- was read. All three are NULL for an uploaded file.
ALTER TABLE documents ADD COLUMN path TEXT;
ALTER TABLE documents ADD COLUMN mtime INTEGER;
ALTER TABLE documents ADD COLUMN size INTEGER;

CREATE INDEX IF NOT EXISTS idx_documents_path ON documents(owner, path);

-- The nearest heading above a piece, so a passage says which section it is
-- from and its embedding knows the topic it sits under.
ALTER TABLE doc_chunks ADD COLUMN heading TEXT;

-- The numbered passages an answer could cite, as JSON: [{n, object_id, file,
-- page, heading, text}]. The app checks each [n] in the answer against it.
ALTER TABLE messages ADD COLUMN sources TEXT;
