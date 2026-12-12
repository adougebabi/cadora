-- One main → dev merge per project. A disconnected worker cannot hold the merge lock forever.
ALTER TABLE projects ADD COLUMN hotfix_main TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN hotfix_space TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN hotfix_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN hotfix_decision TEXT NOT NULL DEFAULT '';
