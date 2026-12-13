-- PM actions belong to the affected run and commit with the scheduler change.
ALTER TABLE runs ADD COLUMN pm_log TEXT NOT NULL DEFAULT '';
