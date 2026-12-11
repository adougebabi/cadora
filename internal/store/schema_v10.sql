-- Schema v10: onboarding. What each space found when it checked a project's repository (read, push) and
-- the GitHub CLI (needed when changes merge through pull requests).
CREATE TABLE project_checks (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  result     TEXT NOT NULL DEFAULT '{}', -- SpaceCheck as JSON
  at         INTEGER NOT NULL DEFAULT 0,
  stale      INTEGER NOT NULL DEFAULT 1,
  asked      INTEGER NOT NULL DEFAULT 0, -- last time a space was asked to check (not asked again for a while)
  PRIMARY KEY (project_id, space_id)
);
