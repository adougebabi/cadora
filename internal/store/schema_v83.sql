-- T-928: when the outstanding access check was requested. A check nobody answers gets a conclusion once the
-- timeout has passed since then (store/space_check.go); rows already waiting (0) are long past it.
ALTER TABLE project_checks ADD COLUMN requested INTEGER NOT NULL DEFAULT 0;
