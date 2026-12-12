-- Quota usage per bot and engine (T-76). One row per finished agent run: the tokens the engine reported
-- (tokens_known=0 keeps "unknown" apart from zero, with the reason), the subscription windows it reported,
-- and, when the run hit a limit, the original evidence and whether the engine said so or cadora judged it.
-- The account is the engine's login on a space (engine_accounts): bots sharing it are summed per bot.
CREATE TABLE quota_usage (
  id             INTEGER PRIMARY KEY,
  project_id     TEXT NOT NULL,
  bot_id         TEXT NOT NULL DEFAULT '',
  engine         TEXT NOT NULL,
  space_id       TEXT NOT NULL DEFAULT '',
  run_id         TEXT NOT NULL DEFAULT '',
  at             INTEGER NOT NULL,
  tokens_known   INTEGER NOT NULL DEFAULT 0,
  tokens_in      INTEGER NOT NULL DEFAULT 0,
  tokens_out     INTEGER NOT NULL DEFAULT 0,
  tokens_cached  INTEGER NOT NULL DEFAULT 0,
  unknown_reason TEXT NOT NULL DEFAULT '',
  windows        TEXT NOT NULL DEFAULT '[]',
  limited        INTEGER NOT NULL DEFAULT 0,
  limit_source   TEXT NOT NULL DEFAULT '', -- engine: the engine said so; local: cadora judged it
  limit_kind     TEXT NOT NULL DEFAULT '', -- the adapter's source (rate_limit_event, 429, text, quick_failure…)
  limit_detail   TEXT NOT NULL DEFAULT '',
  limit_raw      TEXT NOT NULL DEFAULT '',
  account        TEXT NOT NULL DEFAULT '',
  reset_at       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX quota_usage_bot ON quota_usage(bot_id, at);
CREATE INDEX quota_usage_account ON quota_usage(space_id, engine, at);
CREATE INDEX quota_usage_project ON quota_usage(project_id, at);
