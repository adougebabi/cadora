-- Schema v19: a task can be a sub-task of another task in the same project (one level only). The board folds
-- sub-tasks under their parent's card and the parent's detail lists them. '' means a top-level task.
ALTER TABLE tasks ADD COLUMN parent_id TEXT NOT NULL DEFAULT '';
CREATE INDEX tasks_parent ON tasks(parent_id);
