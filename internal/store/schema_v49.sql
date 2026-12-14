-- T-309: dependencies are task IDs only. Some tasks stored an upstream title
-- instead (T-238 waited on "按 bot 计算保底份额与机动槽"), which the scheduler
-- looks up as an ID, never finds and so blocks the whole chain forever.
-- Rewrite an entry to an ID only when it is not already a task ID and exactly
-- one task in the same project has that exact title. Anything else (no match,
-- several matches, placeholders like "T-new-1") keeps its original value; it is
-- left for dependency-anomaly marking, never guessed. Re-running changes nothing.
UPDATE tasks SET deps = (
  SELECT json_group_array(
    CASE WHEN j.type = 'text'
          AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.id = j.value)
          AND (SELECT count(*) FROM tasks x WHERE x.project_id = tasks.project_id AND x.title = j.value) = 1
         THEN (SELECT x.id FROM tasks x WHERE x.project_id = tasks.project_id AND x.title = j.value)
         ELSE j.value END
    ORDER BY j.key)
  FROM json_each(tasks.deps) j
)
WHERE json_valid(deps) AND json_type(deps) = 'array' AND EXISTS (
  SELECT 1 FROM json_each(tasks.deps) j
  WHERE j.type = 'text'
    AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.id = j.value)
    AND (SELECT count(*) FROM tasks x WHERE x.project_id = tasks.project_id AND x.title = j.value) = 1
);
