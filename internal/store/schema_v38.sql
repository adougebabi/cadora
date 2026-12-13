-- A choice can precede recovery. Keep the active fingerprint until recovery,
-- including on answered cards, then allow the same problem to recur.
ALTER TABLE decisions ADD COLUMN report_key TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX active_pm_report ON decisions(project_id, report_key) WHERE report_key <> '';

-- Recheck only projects whose dependency graph or bot eligibility changed.
-- Multiple edits in one transaction (including batch dispatch) coalesce.
CREATE TABLE dependency_watch (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  dirty INTEGER NOT NULL DEFAULT 1,
  alerts TEXT NOT NULL DEFAULT '{}'
);
INSERT INTO dependency_watch(project_id) SELECT id FROM projects;
CREATE TRIGGER dependency_project AFTER INSERT ON projects BEGIN
  INSERT INTO dependency_watch(project_id) VALUES(NEW.id);
END;
CREATE TRIGGER dependency_queue AFTER INSERT ON runs WHEN NEW.state='queued' BEGIN
  UPDATE dependency_watch SET dirty=1 WHERE project_id=(SELECT project_id FROM tasks WHERE id=NEW.task_id);
END;
CREATE TRIGGER dependency_run AFTER UPDATE OF state,cancel ON runs
WHEN OLD.state='queued' OR NEW.state='queued' BEGIN
  UPDATE dependency_watch SET dirty=1 WHERE project_id=(SELECT project_id FROM tasks WHERE id=NEW.task_id);
END;
CREATE TRIGGER dependency_task AFTER UPDATE OF state,deps,size,bot_pinned ON tasks BEGIN
  UPDATE dependency_watch SET dirty=1 WHERE project_id=NEW.project_id;
END;
CREATE TRIGGER dependency_bot_added AFTER INSERT ON bots BEGIN
  UPDATE dependency_watch SET dirty=1 WHERE project_id=NEW.project_id;
END;
CREATE TRIGGER dependency_bot AFTER UPDATE OF enabled,deleted,levels,role ON bots BEGIN
  UPDATE dependency_watch SET dirty=1 WHERE project_id=NEW.project_id;
END;
