-- Schema v33 (T-138): a container follows its sub-tasks more strictly.
-- It is done only once every sub-task is done (merged). A canceled or stopped sub-task keeps it open
-- ('triage', shown as in progress) so PM can tell the person and let them decide. A container the person
-- closed themselves (canceled) stays closed: sub-task changes no longer reopen it.
DROP TRIGGER IF EXISTS task_parent_progress;
CREATE TRIGGER task_parent_progress AFTER UPDATE OF state, parent_id ON tasks
WHEN (NEW.parent_id<>'' OR OLD.parent_id<>'')
 AND (NEW.state<>OLD.state OR NEW.parent_id<>OLD.parent_id)
BEGIN
  UPDATE tasks SET updated=NEW.updated,
    state=CASE WHEN EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id
    ) AND NOT EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id AND c.state<>'done'
    ) THEN 'done' ELSE 'triage' END
  WHERE kind='parent' AND state<>'canceled' AND id IN (OLD.parent_id, NEW.parent_id);
END;
