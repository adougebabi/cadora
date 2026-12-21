-- Why queued dev and design runs wait, sampled every few minutes by the patrol (dispatch_skips.go):
-- waitReasons' reason, and the latest reason a space passed the run over. Kept 30 days.
CREATE TABLE IF NOT EXISTS dispatch_samples (
  project_id TEXT NOT NULL,
  at         INTEGER NOT NULL,
  task_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  skip       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS dispatch_samples_project ON dispatch_samples(project_id, at);
