-- T-755: every message names the project it belongs to, so chat reads filter by project_id in SQL instead
-- of trusting the conversation id. '' is the cross-project inbox chat; '未知' marks a message whose owner
-- cannot be found (project or task gone): it shows in no project's list. Resolution order: the project the
-- conversation names (pm:/group:), the conversation's task (task:), the message's own task (body.taskId),
-- the bot (bot:), the one project the space is assigned to (space:). Running this again changes nothing:
-- the column is skipped when present, the backfill only touches rows still NULL, the rest use IF NOT EXISTS.
ALTER TABLE messages ADD COLUMN project_id TEXT;

UPDATE messages SET project_id = CASE
  WHEN messages.conversation_id = 'inbox' THEN ''
  ELSE coalesce(
    (SELECT p.id FROM projects p WHERE p.id = CASE WHEN substr(messages.conversation_id, 1, 3) = 'pm:' THEN substr(messages.conversation_id, 4)
      WHEN substr(messages.conversation_id, 1, 6) = 'group:' THEN substr(messages.conversation_id, 7) END),
    (SELECT t.project_id FROM tasks t WHERE substr(messages.conversation_id, 1, 5) = 'task:' AND t.id = substr(messages.conversation_id, 6)),
    (SELECT t.project_id FROM tasks t WHERE json_valid(messages.body) AND t.id = json_extract(messages.body, '$.taskId')),
    (SELECT b.project_id FROM bots b WHERE substr(messages.conversation_id, 1, 4) = 'bot:' AND b.id = substr(messages.conversation_id, 5)),
    (SELECT CASE WHEN count(*) = 1 THEN min(a.project_id) END FROM space_assignments a
      WHERE substr(messages.conversation_id, 1, 6) = 'space:' AND a.space_id = substr(messages.conversation_id, 7)),
    '未知')
END
WHERE project_id IS NULL;

CREATE TRIGGER IF NOT EXISTS messages_project AFTER INSERT ON messages WHEN NEW.project_id IS NULL
BEGIN
  UPDATE messages SET project_id = CASE
    WHEN NEW.conversation_id = 'inbox' THEN ''
    ELSE coalesce(
      (SELECT p.id FROM projects p WHERE p.id = CASE WHEN substr(NEW.conversation_id, 1, 3) = 'pm:' THEN substr(NEW.conversation_id, 4)
        WHEN substr(NEW.conversation_id, 1, 6) = 'group:' THEN substr(NEW.conversation_id, 7) END),
      (SELECT t.project_id FROM tasks t WHERE substr(NEW.conversation_id, 1, 5) = 'task:' AND t.id = substr(NEW.conversation_id, 6)),
      (SELECT t.project_id FROM tasks t WHERE json_valid(NEW.body) AND t.id = json_extract(NEW.body, '$.taskId')),
      (SELECT b.project_id FROM bots b WHERE substr(NEW.conversation_id, 1, 4) = 'bot:' AND b.id = substr(NEW.conversation_id, 5)),
      (SELECT CASE WHEN count(*) = 1 THEN min(a.project_id) END FROM space_assignments a
        WHERE substr(NEW.conversation_id, 1, 6) = 'space:' AND a.space_id = substr(NEW.conversation_id, 7)),
      '未知')
  END
  WHERE seq = NEW.seq;
END;

CREATE INDEX IF NOT EXISTS messages_project_conversation ON messages(project_id, conversation_id, seq);
