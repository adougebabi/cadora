-- Schema v31: record the actual model name on each usage_ledger row.
ALTER TABLE usage_ledger ADD COLUMN model TEXT NOT NULL DEFAULT '';
