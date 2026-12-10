-- Schema v5 (M4): task checks, uploaded artifacts, calibration samples.
ALTER TABLE tasks ADD COLUMN checks TEXT NOT NULL DEFAULT '[]';
CREATE TABLE artifacts (
  id      TEXT PRIMARY KEY,
  run_id  TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL,
  name    TEXT NOT NULL,
  path    TEXT NOT NULL,
  sha256  TEXT NOT NULL,
  size    INTEGER NOT NULL,
  meta    TEXT NOT NULL DEFAULT '{}',
  created INTEGER NOT NULL
);
CREATE INDEX artifacts_run ON artifacts(run_id);
-- When the person overrules verification (skips it, or gives a failed task another try), the case is kept
-- to calibrate the verify bot's prompts later (design §6.2).
CREATE TABLE calibration (
  id      INTEGER PRIMARY KEY,
  task_id TEXT NOT NULL,
  run_id  TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL,
  report  TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL
);
