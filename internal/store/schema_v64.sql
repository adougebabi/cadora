-- Rejection notes: what he sent back, one row per point, so the next round answers each one and the
-- retrospective can count send-backs by kind. CREATE ... IF NOT EXISTS keeps it safe if the number moves.
CREATE TABLE IF NOT EXISTS rejection_notes (
  id          INTEGER PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  batch       INTEGER NOT NULL,            -- one rejection = one batch (its first note's id)
  pos         INTEGER NOT NULL,            -- 1-based number within the batch, as the bot sees it
  category    TEXT NOT NULL,               -- visual, requirement, regression, process, other
  anchor_kind TEXT NOT NULL DEFAULT '',    -- criterion, screenshot, prototype, page, or '' for none
  anchor_ref  TEXT NOT NULL DEFAULT '',    -- criterion id, artifact id, prototype id, or page path
  region      TEXT NOT NULL DEFAULT '',    -- {"x","y","w","h"} as fractions of the image, '' for none
  text        TEXT NOT NULL,
  images      TEXT NOT NULL DEFAULT '[]',  -- image ids attached to this point
  criterion   TEXT NOT NULL DEFAULT '',    -- the criterion it became or points at
  by          TEXT NOT NULL DEFAULT '',
  created     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rejection_notes_task ON rejection_notes(task_id, batch);
CREATE INDEX IF NOT EXISTS rejection_notes_project ON rejection_notes(project_id, created);
