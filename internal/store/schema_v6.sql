-- Schema v6 (M5): design prototypes. The HTML lives in the artifact store, never in the project repo.
CREATE TABLE prototypes (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  version        INTEGER NOT NULL,
  run_id         TEXT NOT NULL DEFAULT '',
  html_artifact  TEXT NOT NULL,
  notes_artifact TEXT NOT NULL DEFAULT '',
  note           TEXT NOT NULL DEFAULT '',
  screenshots    TEXT NOT NULL DEFAULT '[]',
  state          TEXT NOT NULL DEFAULT 'draft',
  feedback       TEXT NOT NULL DEFAULT '',
  created        INTEGER NOT NULL
);
CREATE INDEX prototypes_task ON prototypes(task_id);
