-- Schema v4 (M3): PM memory — rolling summary per project, and the person's constraints in their own words.
CREATE TABLE pm_state (
  project_id     TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  summary        TEXT NOT NULL DEFAULT '',
  version        INTEGER NOT NULL DEFAULT 0,
  summarized_seq INTEGER NOT NULL DEFAULT 0,
  progress_log   TEXT NOT NULL DEFAULT '[]',
  updated        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE pm_summaries (
  project_id TEXT NOT NULL,
  version    INTEGER NOT NULL,
  summary    TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (project_id, version)
);
CREATE TABLE constraints (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  source_msg_id TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL DEFAULT 'active',
  created       INTEGER NOT NULL
);
