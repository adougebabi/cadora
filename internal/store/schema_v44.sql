-- T-216: the API engine, the fourth built-in engine next to Claude Code, Codex and Antigravity. One row holds
-- its settings: the interface format (anthropic or openai-compatible), base URL, API key and model. The key
-- stays in this table only; views report whether one is saved and a masked form, never the key.
-- Its limits and rate limits are kept like every engine's, in engine_accounts under its own name ("API 引擎"),
-- so no new table is needed for them. Safe to run again on a database that already has the table.
CREATE TABLE IF NOT EXISTS api_engine (
    id       INTEGER PRIMARY KEY CHECK (id = 1),
    protocol TEXT NOT NULL DEFAULT 'anthropic',
    base_url TEXT NOT NULL DEFAULT '',
    api_key  TEXT NOT NULL DEFAULT '',
    model    TEXT NOT NULL DEFAULT '',
    updated  INTEGER NOT NULL DEFAULT 0
);
