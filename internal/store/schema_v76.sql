-- Record when branches were listed, including successful reads of empty repositories.
ALTER TABLE project_checks ADD COLUMN branches_at INTEGER NOT NULL DEFAULT 0;
UPDATE project_checks SET branches_at=at
WHERE branches_at=0 AND (branches<>'[]' OR (json_extract(NULLIF(facts,''), '$.empty')=1
  AND COALESCE(json_extract(NULLIF(facts,''), '$.targetHead'), '')=''));
