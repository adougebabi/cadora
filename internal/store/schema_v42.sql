-- T-171: dispatch stall reports. One row per project while PM has told the person that dispatch stopped,
-- keyed by the cause (e.g. next_5xx:500, space_offline:S-1); the same cause is reported only once and the
-- row is removed when dispatch recovers, so a later stall is reported again. Safe to run on a database
-- that already has the table.
CREATE TABLE IF NOT EXISTS dispatch_stalls (
    project_id  TEXT PRIMARY KEY,
    cause       TEXT NOT NULL,
    reported_at INTEGER NOT NULL,
    detail      TEXT NOT NULL DEFAULT ''
);
