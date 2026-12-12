-- Keep the original group speaker and message across sweeps and restarts.
CREATE TABLE task_waits (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  cause TEXT NOT NULL,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  checks INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(task_id, cause)
);
