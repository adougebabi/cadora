-- T-353: canceled children no longer block parent completion; real external deps still do.
-- Shared by adoption, manual card actions and automatic progress updates.
CREATE VIEW IF NOT EXISTS task_container_state AS
SELECT p.id, CASE WHEN EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=p.id)
  AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=p.id AND c.state NOT IN ('done','canceled'))
  AND json_valid(p.deps)
  AND NOT EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(p.deps) THEN p.deps ELSE '[]' END) dep
    LEFT JOIN tasks d ON d.id=dep.value AND d.project_id=p.project_id
    WHERE d.id IS NULL OR (d.state<>'done' AND NOT (d.parent_id=p.id AND d.state='canceled'))
  ) THEN 'done' ELSE 'triage' END AS next_state
FROM tasks p;

DROP TRIGGER IF EXISTS task_parent_progress;
CREATE TRIGGER task_parent_progress AFTER UPDATE OF state, parent_id, deps ON tasks
WHEN (NEW.parent_id<>OLD.parent_id OR (NEW.parent_id<>'' AND NEW.state<>OLD.state))
  OR (NEW.kind='parent' AND NEW.deps<>OLD.deps)
BEGIN
  UPDATE tasks SET updated=NEW.updated,
    state=(SELECT next_state FROM task_container_state WHERE id=tasks.id)
  WHERE kind='parent' AND state<>'canceled' AND id IN (OLD.parent_id, NEW.parent_id, NEW.id);
END;

-- Keep this separate so a parent completed by the progress trigger can
-- itself release a dependent batch with SQLite recursive triggers off.
CREATE TRIGGER IF NOT EXISTS task_parent_dependency AFTER UPDATE OF state ON tasks
WHEN (NEW.state='done')<>(OLD.state='done')
BEGIN
  UPDATE tasks SET updated=NEW.updated,
    state=(SELECT next_state FROM task_container_state WHERE id=tasks.id)
  WHERE project_id=NEW.project_id AND kind='parent' AND state<>'canceled'
    AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(tasks.deps) THEN tasks.deps ELSE '[]' END)
                WHERE value=NEW.id);
END;

-- Adding work to an existing completed batch must reopen it immediately.
CREATE TRIGGER IF NOT EXISTS task_parent_insert AFTER INSERT ON tasks
WHEN NEW.parent_id<>''
BEGIN
  UPDATE tasks SET updated=NEW.updated,
    state=(SELECT next_state FROM task_container_state WHERE id=tasks.id)
  WHERE id=NEW.parent_id AND kind='parent' AND state<>'canceled';
END;

UPDATE tasks SET state=(SELECT next_state FROM task_container_state WHERE id=tasks.id),
  updated=unixepoch()*1000
WHERE kind='parent' AND state<>'canceled'
  AND EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id)
  AND state<>(SELECT next_state FROM task_container_state WHERE id=tasks.id);
