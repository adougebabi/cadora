-- Schema v32: who handled a knowledge proposal and when, plus the task it came out of (T-119).
-- Older rows stay 0/'' and the page shows them as unknown.
ALTER TABLE knowledge_proposals ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE knowledge_proposals ADD COLUMN reviewer TEXT NOT NULL DEFAULT '';
-- The task a proposal came out of (a design task, or the task the PM was discussing). task_id is reused for
-- the knowledge task that commits the file, so the origin needs its own column.
ALTER TABLE knowledge_proposals ADD COLUMN origin_task TEXT NOT NULL DEFAULT '';
