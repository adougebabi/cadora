-- Freeze the retention clock when the task ends, even if its metadata changes later.
ALTER TABLE tasks ADD COLUMN cleanup_ended INTEGER NOT NULL DEFAULT 0;
UPDATE tasks SET cleanup_ended=updated WHERE state IN ('done','failed','canceled','parked');
CREATE TRIGGER task_cleanup_end AFTER UPDATE OF state ON tasks WHEN OLD.state <> NEW.state BEGIN
  UPDATE tasks SET cleanup_ended=CASE WHEN NEW.state IN ('done','failed','canceled','parked')
    THEN NEW.updated ELSE 0 END WHERE id=NEW.id;
END;
