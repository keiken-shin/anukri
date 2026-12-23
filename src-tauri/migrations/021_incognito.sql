-- Anukri Schema Migration v21 - a chat that is not kept
--
-- T8.27: 1 means it is in no list, no search, no notes and no graph, and it is
-- deleted with its files when it ends, when the app closes, and at the next
-- start if the app could not do it.
ALTER TABLE sessions ADD COLUMN incognito INTEGER NOT NULL DEFAULT 0;
