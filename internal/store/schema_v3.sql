-- Schema v3 (M2): flow — change areas and the last failure report on tasks, fallback engines, decision kinds.
ALTER TABLE tasks ADD COLUMN areas TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN last_report TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN fallback_engine TEXT NOT NULL DEFAULT '';
ALTER TABLE decisions ADD COLUMN kind TEXT NOT NULL DEFAULT '';
CREATE TABLE check_results (
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  check_id     TEXT NOT NULL,
  criterion_id TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  artifact_ids TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX check_results_run ON check_results(run_id);
