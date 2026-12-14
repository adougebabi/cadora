-- T-328: the structured result of a task's latest verification (JSON, model.AcceptanceResult; '' = none
-- yet, readers fall back to tasks.summary). Migrate skips this file when the column exists.
ALTER TABLE tasks ADD COLUMN acceptance TEXT NOT NULL DEFAULT '';
