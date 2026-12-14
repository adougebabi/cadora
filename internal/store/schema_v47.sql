-- Complete nonempty containers when every child merged or every child was canceled.
DROP TRIGGER IF EXISTS task_parent_progress;
CREATE TRIGGER task_parent_progress AFTER UPDATE OF state, parent_id ON tasks
WHEN (NEW.parent_id<>'' OR OLD.parent_id<>'')
 AND (NEW.state<>OLD.state OR NEW.parent_id<>OLD.parent_id)
BEGIN
  UPDATE tasks SET updated=NEW.updated,
    state=CASE WHEN EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id
    ) AND (NOT EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id AND c.state<>'done'
    ) OR NOT EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id AND c.state<>'canceled'
    )) THEN 'done' ELSE 'triage' END
  WHERE kind='parent' AND state<>'canceled' AND id IN (OLD.parent_id, NEW.parent_id);
END;

-- Reconcile existing open containers without reopening manually closed ones.
UPDATE tasks SET state='done', updated=unixepoch()*1000
WHERE kind='parent' AND state NOT IN ('done','canceled')
  AND EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id)
  AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id AND c.state<>'canceled');
