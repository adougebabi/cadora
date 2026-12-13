-- Human actions are separate from worker results. Keep the original failure intact.
CREATE TABLE step_skips (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL,
    record TEXT NOT NULL
);
CREATE INDEX step_skips_task ON step_skips(task_id);
CREATE INDEX step_skips_run ON step_skips(run_id);
