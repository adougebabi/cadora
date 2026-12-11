-- A paused task remembers the state it was paused in, to resume there.
ALTER TABLE tasks ADD COLUMN paused_from TEXT NOT NULL DEFAULT '';
