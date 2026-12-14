-- T-303 (v50, renumbered at merge: dev already took v48/v49): a pause is scoped to the bot that hit it on that space's engine account (limit_bot, '' = every bot on
-- the account), and is probed at a fixed interval until the engine answers again (probe_at, probe_note, probes).
-- migrate() skips each ADD COLUMN whose column already exists, so a partly upgraded database is safe.
ALTER TABLE engine_accounts ADD COLUMN limit_bot TEXT NOT NULL DEFAULT '';
ALTER TABLE engine_accounts ADD COLUMN probe_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE engine_accounts ADD COLUMN probe_note TEXT NOT NULL DEFAULT '';
ALTER TABLE engine_accounts ADD COLUMN probes INTEGER NOT NULL DEFAULT 0;
