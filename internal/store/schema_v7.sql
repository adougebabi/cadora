-- Schema v7 (M6): usage ledger and subscription-window utilization.
CREATE TABLE usage_ledger (
  id         INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  bot_id     TEXT NOT NULL DEFAULT '',
  run_id     TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL,          -- run, pm
  engine     TEXT NOT NULL DEFAULT '',
  tokens_in  INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost       REAL NOT NULL DEFAULT 0, -- USD (for subscriptions: the CLI's API-equivalent figure)
  seconds    INTEGER NOT NULL DEFAULT 0,
  day        TEXT NOT NULL,          -- local date, YYYY-MM-DD
  at         INTEGER NOT NULL
);
CREATE INDEX usage_project_day ON usage_ledger(project_id, day);
ALTER TABLE engine_accounts ADD COLUMN utilization REAL NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN extra_runs INTEGER NOT NULL DEFAULT 0;
