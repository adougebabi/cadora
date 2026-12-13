-- Older queues have no move history. Preserve positions that differ from
-- the old default (newest first within priority).
ALTER TABLE tasks ADD COLUMN queue_manual INTEGER NOT NULL DEFAULT 0;
WITH positions AS (
    SELECT id,
        row_number() OVER (PARTITION BY project_id ORDER BY queue_pos,id) AS actual,
        row_number() OVER (PARTITION BY project_id ORDER BY
            CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, rowid DESC) AS expected
    FROM tasks WHERE kind <> 'parent' AND state NOT IN ('done','canceled')
)
UPDATE tasks SET queue_manual=1 WHERE id IN (SELECT id FROM positions WHERE actual<>expected);

-- Keep the original group speaker and message across sweeps and restarts.
CREATE TABLE task_waits (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  cause TEXT NOT NULL,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  checks INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(task_id, cause)
);

-- One main → dev merge per project. A disconnected worker cannot hold the merge lock forever.
ALTER TABLE projects ADD COLUMN hotfix_main TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN hotfix_space TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN hotfix_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN hotfix_decision TEXT NOT NULL DEFAULT '';
