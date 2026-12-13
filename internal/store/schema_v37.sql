-- StartInvestigation queued the task without an initial assignee. Keep
-- reassignedTo (the later handoff) independent of the original recipient.
UPDATE messages SET body = json_set(body, '$.to', '')
WHERE conversation_id LIKE 'group:%' AND kind = 'dispatch' AND author = 'pm'
  AND json_valid(body)
  AND json_extract(body, '$.note') LIKE '发起调查%'
  AND json_extract(body, '$.to') IS NULL;

-- PM actions belong to the affected run and commit with the scheduler change.
ALTER TABLE runs ADD COLUMN pm_log TEXT NOT NULL DEFAULT '';
