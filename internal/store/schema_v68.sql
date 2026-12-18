-- PM's review of a prototype version (verdict, one-line view, notes), as data: shown as "PM 的看法" and
-- sent back as is when he chooses "按 PM 意见打回". Matched by content, so the number can move.
ALTER TABLE prototypes ADD COLUMN pm_review TEXT NOT NULL DEFAULT '';
