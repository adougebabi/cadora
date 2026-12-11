-- Schema v21: why a task does (or does not) get a design stage, and the record of skipping it.
-- design_reason is PM's note when it creates the task ("有新页面，先出原型" / "只改后端，不用设计").
-- design_skip is set when the person skips the design: JSON {"by": user, "at": ms, "designTask": id, "devTask": id},
-- on both the dev task and the canceled design task, so either detail page shows who skipped it and when.
ALTER TABLE tasks ADD COLUMN design_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN design_skip TEXT NOT NULL DEFAULT '';
