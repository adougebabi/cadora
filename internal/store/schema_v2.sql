-- Schema v2 (M1): run queue, space invites, engine keys on bots, task briefs.
ALTER TABLE runs ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
ALTER TABLE runs ADD COLUMN heartbeat INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN spec TEXT NOT NULL DEFAULT '{}';
ALTER TABLE runs ADD COLUMN result TEXT NOT NULL DEFAULT '{}';
ALTER TABLE runs ADD COLUMN cancel INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN created INTEGER NOT NULL DEFAULT 0;
ALTER TABLE spaces ADD COLUMN version TEXT NOT NULL DEFAULT '';
ALTER TABLE spaces ADD COLUMN detected TEXT NOT NULL DEFAULT '{}';
ALTER TABLE bots ADD COLUMN engine_key TEXT NOT NULL DEFAULT '';
UPDATE bots SET engine_key = CASE engine WHEN 'Claude Code' THEN 'claude' WHEN 'Codex' THEN 'codex' WHEN 'OpenCode' THEN 'opencode' ELSE '' END;
ALTER TABLE tasks ADD COLUMN brief TEXT NOT NULL DEFAULT '';
CREATE TABLE space_invites (
  code_hash BLOB PRIMARY KEY,
  created   INTEGER NOT NULL,
  expires   INTEGER NOT NULL,
  used      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX runs_state ON runs(state, created);
