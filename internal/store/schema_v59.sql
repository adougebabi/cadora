-- PM retrospectives (docs/pm-retro-plan.md, step 2). One row per retrospective PM was asked to write:
--   kind      weekly (every Monday morning), hotspot (one target reopened or sent back again and again)
--   key       what it is about, unique per project and kind: the week (2026-12-14) or the hotspot's fingerprint
--   files, tasks  a hotspot's files and tasks: PM may not create or retry work on them until the person
--             answers decision_id with "continue"
CREATE TABLE IF NOT EXISTS retro_runs (
  id          INTEGER PRIMARY KEY,
  project_id  TEXT NOT NULL,
  kind        TEXT NOT NULL,
  key         TEXT NOT NULL,
  since       INTEGER NOT NULL DEFAULT 0,
  until       INTEGER NOT NULL DEFAULT 0,
  subject     TEXT NOT NULL DEFAULT '',
  files       TEXT NOT NULL DEFAULT '[]',
  tasks       TEXT NOT NULL DEFAULT '[]',
  decision_id TEXT NOT NULL DEFAULT '',
  created     INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS retro_runs_key ON retro_runs(project_id, kind, key);
