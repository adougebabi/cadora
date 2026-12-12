-- Schema v35 (T-157): track per-project proactive PM progress reports (queue stuck/recovery
-- fingerprint and standalone batch merge watermark) so each transition is announced once.
ALTER TABLE pm_state ADD COLUMN queue_stuck_key TEXT NOT NULL DEFAULT '';
ALTER TABLE pm_state ADD COLUMN queue_stuck_summary TEXT NOT NULL DEFAULT '';
ALTER TABLE pm_state ADD COLUMN batch_reported_at INTEGER NOT NULL DEFAULT 0;
