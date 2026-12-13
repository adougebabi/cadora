-- T-154: PM patrol. Every pass is logged in patrol_runs; every anomaly it finds is one row in
-- patrol_anomalies, keyed by a stable fingerprint while it stays open, and linked to the task's run so
-- it shows up in that task's run records. run_progress and space_reports give the patrol the
-- "last real progress" of a run and "what the space says it is running" without touching the
-- scheduler's own tables. Every statement checks for existing objects so a partly applied database is safe.
CREATE TABLE IF NOT EXISTS patrol_runs (
    id      INTEGER PRIMARY KEY,
    at      INTEGER NOT NULL,
    trigger TEXT NOT NULL,
    found   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS patrol_runs_at ON patrol_runs(at);
CREATE TABLE IF NOT EXISTS patrol_anomalies (
    id          INTEGER PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    kind        TEXT NOT NULL,
    project_id  TEXT NOT NULL DEFAULT '',
    task_id     TEXT NOT NULL DEFAULT '',
    tasks       TEXT NOT NULL DEFAULT '[]',
    run_id      TEXT NOT NULL DEFAULT '',
    space_id    TEXT NOT NULL DEFAULT '',
    first_seen  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL,
    resolved_at INTEGER NOT NULL DEFAULT 0,
    trigger     TEXT NOT NULL DEFAULT '',
    detail      TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS patrol_anomalies_open ON patrol_anomalies(fingerprint) WHERE resolved_at=0;
CREATE INDEX IF NOT EXISTS patrol_anomalies_task ON patrol_anomalies(task_id);
CREATE INDEX IF NOT EXISTS patrol_anomalies_run ON patrol_anomalies(run_id);
CREATE INDEX IF NOT EXISTS patrol_anomalies_project ON patrol_anomalies(project_id, first_seen);
CREATE TABLE IF NOT EXISTS run_progress (
    run_id TEXT PRIMARY KEY,
    at     INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS space_reports (
    space_id TEXT PRIMARY KEY,
    running  TEXT NOT NULL DEFAULT '[]',
    at       INTEGER NOT NULL
);
