-- Schema v12: task priority, size and an explicit queue order.
-- priority/size come from PM or the person when the task is created; priority only decides where a new task
-- enters the queue. queue_pos is the order within the project: smaller runs first. Only open tasks (not done,
-- not canceled) are in the queue; their positions are renumbered 1..n whenever the queue changes.
ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE tasks ADD COLUMN size TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE tasks ADD COLUMN queue_pos INTEGER NOT NULL DEFAULT 0;
-- Existing open tasks keep the order they were created in.
UPDATE tasks SET queue_pos = (SELECT COUNT(*) FROM tasks q WHERE q.project_id = tasks.project_id
  AND q.state NOT IN ('done','canceled') AND (q.rowid < tasks.rowid)) + 1
  WHERE state NOT IN ('done','canceled');
CREATE INDEX tasks_queue ON tasks(project_id, queue_pos);
