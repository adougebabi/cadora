-- Schema v16: code-mode design records branch and commit SHA on prototypes; html_artifact may be empty or null.
CREATE TABLE prototypes_new (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  version        INTEGER NOT NULL,
  run_id         TEXT NOT NULL DEFAULT '',
  html_artifact  TEXT DEFAULT '',
  notes_artifact TEXT NOT NULL DEFAULT '',
  note           TEXT NOT NULL DEFAULT '',
  screenshots    TEXT NOT NULL DEFAULT '[]',
  state          TEXT NOT NULL DEFAULT 'draft',
  feedback       TEXT NOT NULL DEFAULT '',
  branch         TEXT NOT NULL DEFAULT '',
  commit_sha     TEXT NOT NULL DEFAULT '',
  created        INTEGER NOT NULL
);
INSERT INTO prototypes_new(id, task_id, version, run_id, html_artifact, notes_artifact, note, screenshots, state, feedback, branch, commit_sha, created)
SELECT id, task_id, version, run_id, html_artifact, notes_artifact, note, screenshots, state, feedback, '', '', created FROM prototypes;
DROP TABLE prototypes;
ALTER TABLE prototypes_new RENAME TO prototypes;
CREATE INDEX prototypes_task ON prototypes(task_id);
