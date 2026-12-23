-- Anukri Schema Migration v20 - put a chat or a workspace away
--
-- T8.10: 1 means it is out of the side bar and the lists. Nothing is deleted:
-- it is on the Archive page and in Search, and its notes and ideas still count.
ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
