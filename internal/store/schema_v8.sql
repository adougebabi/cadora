-- Schema v8: knowledge layer. Snapshots of the repository's .cadora/ knowledge files and change proposals.
CREATE TABLE knowledge_snapshots (
  project_id TEXT PRIMARY KEY,
  sha        TEXT NOT NULL,
  files      TEXT NOT NULL DEFAULT '{}',  -- path → content
  at         INTEGER NOT NULL,            -- last time a space confirmed it
  stale      INTEGER NOT NULL DEFAULT 0   -- the target branch moved (a merge): refresh soon
);
CREATE TABLE knowledge_proposals (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  path       TEXT NOT NULL,
  content    TEXT NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL DEFAULT 'pm',   -- pm, design, person
  state      TEXT NOT NULL DEFAULT 'open', -- open, approved, rejected
  task_id    TEXT NOT NULL DEFAULT '',
  created    INTEGER NOT NULL
);
CREATE INDEX knowledge_proposals_state ON knowledge_proposals(state);
