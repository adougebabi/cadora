-- T-306: a manual release can lift a local pause (repeated quick failures) as well as a quota limit.
-- Record which one it lifted so the engine log can say so. Migrate skips this file when the column exists.
ALTER TABLE quota_resets ADD COLUMN local_pause INTEGER NOT NULL DEFAULT 0;
