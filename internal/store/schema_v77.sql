-- How many heavy steps (a verification's setup, services and checks; a code-mode preview build) a space runs
-- at once, set on the Spaces page. 0: the space's own default (half its slots, or heavyRuns in its config).
ALTER TABLE spaces ADD COLUMN heavy_runs INTEGER NOT NULL DEFAULT 0;
