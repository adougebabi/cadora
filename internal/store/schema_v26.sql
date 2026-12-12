-- Cancellation is audit-only. Only a new quota report consumes a reset.
CREATE TABLE quota_resets (
  id INTEGER PRIMARY KEY,
  space_id TEXT NOT NULL,
  engine TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL,
  canceled_by TEXT NOT NULL DEFAULT '',
  canceled_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX quota_history ON quota_resets(space_id,engine,id);
ALTER TABLE engine_accounts ADD COLUMN reset_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN quota_reset_id INTEGER NOT NULL DEFAULT 0;
