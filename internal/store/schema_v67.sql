-- Things he says to a bot while its run is going (run_steers): handed to the run on its next progress
-- report and written into the engine's input, instead of waiting for the next run. CREATE ... IF NOT
-- EXISTS keeps it safe if the number moves.
CREATE TABLE IF NOT EXISTS run_steers (
  id        INTEGER PRIMARY KEY,
  run_id    TEXT NOT NULL,
  task_id   TEXT NOT NULL,
  text      TEXT NOT NULL,
  by        TEXT NOT NULL DEFAULT '',
  created   INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS run_steers_run ON run_steers(run_id, delivered);
