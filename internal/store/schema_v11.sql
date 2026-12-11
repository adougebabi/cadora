-- Schema v11: deleting bots and changing a project's target branch from the app.
-- A deleted bot stays in the table (marked) so tasks, runs and messages that name it still show who did the work.
ALTER TABLE bots ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
-- Each task keeps the target branch it was opened against: changing the project's branch only affects new tasks.
ALTER TABLE tasks ADD COLUMN target_branch TEXT NOT NULL DEFAULT '';
UPDATE tasks SET target_branch = COALESCE((SELECT target_branch FROM projects WHERE projects.id = tasks.project_id), '');
CREATE TRIGGER tasks_target_branch AFTER INSERT ON tasks WHEN NEW.target_branch = '' BEGIN
  UPDATE tasks SET target_branch = COALESCE((SELECT target_branch FROM projects WHERE id = NEW.project_id), '') WHERE id = NEW.id;
END;
-- The branches a space saw in the repository when it last checked the project (for picking a target branch).
ALTER TABLE project_checks ADD COLUMN branches TEXT NOT NULL DEFAULT '[]';
-- The branch a project's target branch was changed from, and when (shown next to the branch).
ALTER TABLE projects ADD COLUMN target_prev TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN target_changed INTEGER NOT NULL DEFAULT 0;
