-- T-812: temporary per-project slot priority and the project fairness switch.
CREATE TABLE IF NOT EXISTS slot_overrides (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  created INTEGER NOT NULL,
  until INTEGER NOT NULL,
  revoked_by TEXT NOT NULL DEFAULT '',
  revoked_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS slot_overrides_project_until ON slot_overrides(project_id, until);
