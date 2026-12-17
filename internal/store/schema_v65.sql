-- When an open decision takes its recommended option by itself (0: never). Matched by content, so the
-- number can move at merge time.
ALTER TABLE decisions ADD COLUMN auto_at INTEGER NOT NULL DEFAULT 0;
