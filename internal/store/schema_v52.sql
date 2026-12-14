-- T-265: a task can name the API engine instance it runs on (0 = none). Deleting an instance that an
-- unfinished task still names is refused. Migrate skips this file when the column exists.
ALTER TABLE tasks ADD COLUMN api_instance_id INTEGER NOT NULL DEFAULT 0;
