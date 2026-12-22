-- Automatic plan repairs share the first run's answer snapshot and have their own retry budget.
CREATE TABLE IF NOT EXISTS plan_repairs (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    answer_through INTEGER NOT NULL,
    attempt INTEGER NOT NULL
);
