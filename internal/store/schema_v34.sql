-- Schema v34 (T-145): pushes to the target branch made outside the task flow are noticed.
-- target_heads: the target branch heads already known for the project (merged by the flow, or seen and
--   handled), newest first, JSON array. A head not in it is a push from outside the flow.
-- dev_sync: the target head a task is being synced to after such a push ('' when it is not).
ALTER TABLE projects ADD COLUMN target_heads TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN dev_sync TEXT NOT NULL DEFAULT '';
