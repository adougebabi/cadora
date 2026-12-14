-- T-264: snapshot the singleton for instance storage. Existing readers still use api_engine.
CREATE TABLE IF NOT EXISTS api_engine_instances (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL,
    protocol        TEXT NOT NULL DEFAULT 'anthropic',
    base_url        TEXT NOT NULL DEFAULT '',
    api_key         TEXT NOT NULL DEFAULT '',
    model           TEXT NOT NULL DEFAULT '',
    max_concurrency INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrency > 0),
    enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated         INTEGER NOT NULL DEFAULT 0
);

-- Keep the singleton's stable id so replay preserves renamed or edited instances.
INSERT INTO api_engine_instances (id, name, protocol, base_url, api_key, model, updated)
SELECT id, 'API 引擎', protocol, base_url, api_key, model, updated
FROM api_engine WHERE id = 1
ON CONFLICT(id) DO NOTHING;
