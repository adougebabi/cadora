-- Allow each API engine instance to opt in to extended thinking/reasoning for PM (off by default).
ALTER TABLE api_engine_instances ADD COLUMN thinking INTEGER NOT NULL DEFAULT 0;
