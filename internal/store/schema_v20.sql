-- Bot pool: which task sizes a bot takes ('[]': any), and whether a task keeps the bot it was given
-- (a person or PM named it) or takes any suitable bot when it runs.
ALTER TABLE bots ADD COLUMN levels TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN bot_pinned INTEGER NOT NULL DEFAULT 0;
-- Quick failures in a row per engine on a space, for pausing an engine that keeps failing.
ALTER TABLE engine_accounts ADD COLUMN fails INTEGER NOT NULL DEFAULT 0;
