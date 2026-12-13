-- Compensating migration for v36. SQL was appended to schema_v36.sql after it
-- shipped, so databases recorded as v36 (and the v37-v42 databases upgraded
-- from them) may lack task_waits and the four projects.hotfix_* columns.
-- Without them /space/v1/next fails and no space can claim work.
-- Every step checks the live schema first; complete databases are unchanged.
-- The hotfix_* columns are added from Go (repairV36Leftovers): SQLite has no
-- ADD COLUMN IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS task_waits (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  cause TEXT NOT NULL,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  checks INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(task_id, cause)
);
