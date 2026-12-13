-- A choice can precede recovery. Keep the active fingerprint until recovery,
-- including on answered cards, then allow the same problem to recur.
ALTER TABLE decisions ADD COLUMN report_key TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX active_pm_report ON decisions(project_id, report_key) WHERE report_key <> '';

-- PM actions belong to the affected run and commit with the scheduler change.
ALTER TABLE runs ADD COLUMN pm_log TEXT NOT NULL DEFAULT '';
