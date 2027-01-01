-- Use cases (usecase.go): one script per task that shows, on a running program, whether the thing the person
-- asked for works. Written on the old code before development, then decides the verification, runs again
-- after the merge, and is replayed by the patrol.
CREATE TABLE IF NOT EXISTS usecases (
  task_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  front_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '{}',
  base_sha TEXT NOT NULL DEFAULT '',
  base_output TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'pending',
  merged_sha TEXT NOT NULL DEFAULT '',
  due INTEGER NOT NULL DEFAULT 0,
  asked INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  last_at INTEGER NOT NULL DEFAULT 0,
  last_sha TEXT NOT NULL DEFAULT '',
  last_code INTEGER NOT NULL DEFAULT 0,
  last_output TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS usecases_due ON usecases(project_id, due);
CREATE INDEX IF NOT EXISTS usecases_front ON usecases(front_id);
