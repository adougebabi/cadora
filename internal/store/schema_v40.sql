-- T-167: a task can be switched to the engine's model API ("api") while the engine itself stays on its
-- subscription CLI. Empty: follow the engine's own mode (Settings → engines).
ALTER TABLE tasks ADD COLUMN engine_mode TEXT NOT NULL DEFAULT '';
