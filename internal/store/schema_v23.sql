-- Both counts are included in tokens_in. Only reads are cache hits.
ALTER TABLE usage_ledger ADD COLUMN tokens_cached INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_ledger ADD COLUMN tokens_cache_write INTEGER NOT NULL DEFAULT 0;
