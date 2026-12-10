-- Schema v1. Times are Unix milliseconds. Table and column names never carry the product name.
CREATE TABLE users (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE,
  salt    BLOB NOT NULL,
  hash    BLOB NOT NULL,
  rounds  INTEGER NOT NULL,
  created INTEGER NOT NULL
);
CREATE TABLE sessions (
  secret_hash BLOB PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf        TEXT NOT NULL,
  expires     INTEGER NOT NULL
);
CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  repo          TEXT NOT NULL DEFAULT '',
  target_branch TEXT NOT NULL DEFAULT 'main',
  settings      TEXT NOT NULL,
  created       INTEGER NOT NULL
);
CREATE TABLE spaces (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash BLOB,
  state      TEXT NOT NULL DEFAULT 'offline',
  last_seen  INTEGER NOT NULL DEFAULT 0,
  labels     TEXT NOT NULL DEFAULT '[]',
  slots      INTEGER NOT NULL DEFAULT 1,
  cpu        TEXT NOT NULL DEFAULT '',
  memory     TEXT NOT NULL DEFAULT ''
);
CREATE TABLE space_assignments (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, space_id)
);
CREATE TABLE engine_accounts (
  space_id      TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  engine        TEXT NOT NULL,
  state         TEXT NOT NULL,
  limited_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (space_id, engine)
);
CREATE TABLE bots (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role            TEXT NOT NULL,
  name            TEXT NOT NULL,
  engine          TEXT NOT NULL,
  model           TEXT NOT NULL DEFAULT '',
  space_id        TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'idle',
  current_task_id TEXT NOT NULL DEFAULT '',
  activity        TEXT NOT NULL DEFAULT '',
  last_seen       INTEGER NOT NULL DEFAULT 0,
  cost_today      REAL NOT NULL DEFAULT 0,
  enabled         INTEGER NOT NULL DEFAULT 1,
  avatar          TEXT NOT NULL,
  position        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE tasks (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  title         TEXT NOT NULL,
  state         TEXT NOT NULL,
  parked_reason TEXT NOT NULL DEFAULT '',
  bot_id        TEXT NOT NULL DEFAULT '',
  criteria      TEXT NOT NULL DEFAULT '[]',
  deps          TEXT NOT NULL DEFAULT '[]',
  rework_count  INTEGER NOT NULL DEFAULT 0,
  branch        TEXT NOT NULL DEFAULT '',
  milestone     TEXT NOT NULL DEFAULT '',
  prototype_id  TEXT NOT NULL DEFAULT '',
  summary       TEXT NOT NULL DEFAULT '',
  flags         TEXT NOT NULL DEFAULT '[]',
  updated       INTEGER NOT NULL
);
CREATE INDEX tasks_project ON tasks(project_id);
CREATE TABLE runs (
  id       TEXT PRIMARY KEY,
  task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  bot_id   TEXT NOT NULL,
  space_id TEXT NOT NULL,
  engine   TEXT NOT NULL,
  state    TEXT NOT NULL,
  started  INTEGER NOT NULL,
  ended    INTEGER NOT NULL DEFAULT 0,
  summary  TEXT NOT NULL DEFAULT '',
  minutes  INTEGER NOT NULL DEFAULT 0,
  cost     REAL
);
CREATE INDEX runs_task ON runs(task_id);
CREATE TABLE messages (
  seq             INTEGER PRIMARY KEY,
  id              TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL,
  author          TEXT NOT NULL,
  kind            TEXT NOT NULL,
  at              INTEGER NOT NULL,
  body            TEXT NOT NULL
);
CREATE INDEX messages_conversation ON messages(conversation_id, at);
CREATE TABLE decisions (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id        TEXT NOT NULL DEFAULT '',
  question       TEXT NOT NULL,
  options        TEXT NOT NULL,
  recommendation TEXT NOT NULL DEFAULT '',
  choice         TEXT NOT NULL DEFAULT '',
  state          TEXT NOT NULL DEFAULT 'open',
  created        INTEGER NOT NULL
);
CREATE TABLE debts (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id    TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL,
  state      TEXT NOT NULL DEFAULT 'open',
  created    INTEGER NOT NULL
);
-- Inbox items are derived from the tables above; dismissing an informational item records it here.
CREATE TABLE inbox_dismissed (
  item_key TEXT PRIMARY KEY,
  at       INTEGER NOT NULL
);
CREATE TABLE reads (
  conversation_id TEXT PRIMARY KEY,
  last_seq        INTEGER NOT NULL
);
CREATE TABLE counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
