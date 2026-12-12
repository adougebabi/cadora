-- The current pause is shared by a space's engine. Keep its full evidence on the originating run.
ALTER TABLE runs ADD COLUMN limit_record TEXT NOT NULL DEFAULT '';
ALTER TABLE engine_accounts ADD COLUMN limit_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE engine_accounts ADD COLUMN limit_reset INTEGER NOT NULL DEFAULT 0;
ALTER TABLE engine_accounts ADD COLUMN limit_source TEXT NOT NULL DEFAULT '';
