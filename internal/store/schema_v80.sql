-- T-805: local records for Cadora issue submissions, added after v79 was published.
CREATE TABLE IF NOT EXISTS cadora_issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  area TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  task_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL,
  repo TEXT NOT NULL,
  state TEXT NOT NULL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  issue_number INTEGER NOT NULL DEFAULT 0,
  issue_url TEXT NOT NULL DEFAULT '',
  issue_state TEXT NOT NULL DEFAULT '',
  state_reason TEXT NOT NULL DEFAULT '',
  synced_at INTEGER NOT NULL DEFAULT 0,
  sync_error TEXT NOT NULL DEFAULT '',
  error_code TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  error_raw TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  report_count INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cadora_issues_project_created ON cadora_issues(project_id, created);
CREATE INDEX IF NOT EXISTS cadora_issues_project_fingerprint ON cadora_issues(project_id, fingerprint);
