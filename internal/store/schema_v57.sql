-- Technical plans: each version a plan bot writes for a plan task, his feedback, and the tasks approval made.
CREATE TABLE IF NOT EXISTS plans (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  run_id TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  effort TEXT NOT NULL DEFAULT '',
  cost REAL NOT NULL DEFAULT 0,
  feedback TEXT NOT NULL DEFAULT '',
  tasks TEXT NOT NULL DEFAULT '[]',
  created INTEGER NOT NULL,
  PRIMARY KEY(task_id, version)
);
