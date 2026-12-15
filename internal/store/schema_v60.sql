-- Daily site audit (docs/cadora-direction.md B4-2): the latest report per project and what it found.
CREATE TABLE IF NOT EXISTS site_audits (
  project_id TEXT PRIMARY KEY,
  space_id   TEXT NOT NULL DEFAULT '',
  at         INTEGER NOT NULL DEFAULT 0,
  asked      INTEGER NOT NULL DEFAULT 0,
  head       TEXT NOT NULL DEFAULT '',
  result     TEXT NOT NULL DEFAULT '{}',
  findings   TEXT NOT NULL DEFAULT '[]',
  fresh      TEXT NOT NULL DEFAULT '[]' -- the last batch PM told about (what "建任务修" uses)
);
