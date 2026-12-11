-- Schema v15: replace settings.designStage (bool) with settings.designMode ("code" | "prototype" | "off").
-- Projects that had designStage=true become "prototype"; those with designStage=false (or unset) become "off".
UPDATE projects
SET settings = json_remove(
  json_set(
    settings,
    '$.designMode',
    CASE
      WHEN json_extract(settings, '$.designMode') IN ('code', 'prototype', 'off') THEN json_extract(settings, '$.designMode')
      WHEN json_type(settings, '$.designStage') = 'true' OR json_extract(settings, '$.designStage') = 1 THEN 'prototype'
      ELSE 'off'
    END
  ),
  '$.designStage'
)
WHERE json_valid(settings)
  AND (json_type(settings, '$.designStage') IS NOT NULL OR json_type(settings, '$.designMode') IS NULL);
