-- Anukri Schema Migration v18 - what a chat may use, and what a run checked
--
-- T9.36: the switches of a chat (web search, changing files) were kept in the
-- window only, so a restart forgot them. NULL means the person never chose.
ALTER TABLE sessions ADD COLUMN tools TEXT;

-- T9.22: how many source numbers or quotations in the answer no passage
-- carries. NULL means nothing was checked: the run had no sources.
ALTER TABLE runs ADD COLUMN unfound_sources INTEGER;

-- T9.18: what the project's own checks said after the run's changes were
-- applied, as JSON. NULL means they have not run.
ALTER TABLE runs ADD COLUMN checks TEXT;
