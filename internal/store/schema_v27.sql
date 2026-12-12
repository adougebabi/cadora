-- The merge queue repairs conflicts itself (no rework, no person): script first on the space, then a dev
-- bot that takes small tasks (a resolve run), then the task's own dev bot.
--   merge_repair_at when the current conflict repair started (0: none). A task under repair already went
--                   through the merge queue, so the person had let it merge: once repaired and verified
--                   again it merges without asking a second time. Repairs touching the same files go one
--                   at a time in this order.
--   conflict_files  what the last merge conflicted on; changed_files what the task branch changes.
--   conflict_count  merge-queue repairs so far: counted apart from rework_count (not the bot's fault).
ALTER TABLE tasks ADD COLUMN merge_repair_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN conflict_files TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN changed_files TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN conflict_count INTEGER NOT NULL DEFAULT 0;
-- A run the merge queue asked for (repairing a conflict) does not count towards the task's run cap.
ALTER TABLE runs ADD COLUMN repair INTEGER NOT NULL DEFAULT 0;
