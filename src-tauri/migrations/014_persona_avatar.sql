-- Anukri Schema Migration v14 - A picture for each persona
--
-- `avatar` names one of the bundled pictures in public/personas (p01 to p16).
-- Existing personas get one at random; new ones get one in create_persona.

ALTER TABLE personas ADD COLUMN avatar TEXT;

UPDATE personas SET avatar = 'p' || printf('%02d', (abs(random()) % 16) + 1);
