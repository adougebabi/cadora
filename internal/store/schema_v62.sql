-- PM picks its chat model as an API engine instance, like any bot. What the old「设置 → 模型」held and the
-- instances lacked: whether the model reads images, and an optional price (USD per million tokens; 0 = the
-- built-in price table by model name).
ALTER TABLE api_engine_instances ADD COLUMN vision INTEGER NOT NULL DEFAULT 0 CHECK (vision IN (0, 1));
ALTER TABLE api_engine_instances ADD COLUMN price_in REAL NOT NULL DEFAULT 0;
ALTER TABLE api_engine_instances ADD COLUMN price_out REAL NOT NULL DEFAULT 0;
