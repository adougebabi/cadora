-- Only automatic containers have a derived lifecycle. Legacy tasks with children
-- retain their runs and state. Match the board's progress (exclude canceled work).
CREATE UNIQUE INDEX tasks_parent_title ON tasks(project_id, title) WHERE kind='parent';

CREATE TRIGGER task_parent_progress AFTER UPDATE OF state, parent_id ON tasks
WHEN (NEW.parent_id<>'' OR OLD.parent_id<>'')
 AND (NEW.state<>OLD.state OR NEW.parent_id<>OLD.parent_id)
BEGIN
  UPDATE tasks SET updated=NEW.updated,
    state=CASE WHEN EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id AND c.state='done'
    ) AND NOT EXISTS (
      SELECT 1 FROM tasks c WHERE c.parent_id=tasks.id AND c.state NOT IN ('done','canceled')
    ) THEN 'done' ELSE 'triage' END
  WHERE kind='parent' AND id IN (OLD.parent_id, NEW.parent_id);
END;
