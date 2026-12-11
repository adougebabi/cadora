-- Schema v13: what a space saw in the repository while checking it (project docs, package manager), plus a
-- few files PM reads when it drafts a project description.
ALTER TABLE project_checks ADD COLUMN facts TEXT NOT NULL DEFAULT '';
