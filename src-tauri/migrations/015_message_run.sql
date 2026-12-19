-- Anukri Schema Migration v15 - which run wrote this message
--
-- Phase 5, T5.1 of docs/specs/2026-11-23-local-harness-restructure.md.
--
-- The `runs` and `steps` tables already record why a run stopped, how many
-- steps it used against its cap, and whether an answer was cut off. None of it
-- was reachable from the chat, because a message did not say which run wrote
-- it, and matching the two by timestamp is a guess.
--
-- NULL means the message came from before this column existed, or was typed by
-- the user. No backfill: a guessed link is worse than none, and the old runs
-- are still listed on their own.

ALTER TABLE messages ADD COLUMN run_id TEXT REFERENCES runs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_messages_run ON messages(run_id);
