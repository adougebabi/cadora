-- StartInvestigation queued the task without an initial assignee. Keep
-- reassignedTo (the later handoff) independent of the original recipient.
UPDATE messages SET body = json_set(body, '$.to', '')
WHERE conversation_id LIKE 'group:%' AND kind = 'dispatch' AND author = 'pm'
  AND json_valid(body)
  AND json_extract(body, '$.note') LIKE '发起调查%'
  AND json_extract(body, '$.to') IS NULL;
