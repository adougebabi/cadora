-- Schema v30: a task remembers the person's message it came from, so PM can report back when it ends
-- (design §7.6). reported is the state PM last reported ('' = nothing reported yet).
ALTER TABLE tasks ADD COLUMN origin_conv TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN origin_msg TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN reported TEXT NOT NULL DEFAULT '';

-- Project memory (design §7.7): the constraints table also holds facts the person mentioned ("deployed on
-- the Tencent VPS, compose in /srv/app"). kind: constraint | fact. state: active | suggested (an
-- investigation proposed it; waits for the person) | deleted. source: who wrote it (pm, investigate, user).
ALTER TABLE constraints ADD COLUMN kind TEXT NOT NULL DEFAULT 'constraint';
ALTER TABLE constraints ADD COLUMN tags TEXT NOT NULL DEFAULT '';
ALTER TABLE constraints ADD COLUMN source TEXT NOT NULL DEFAULT 'pm';

-- Investigations (design §7.8): where to look (a space id, name or label the person named), and the
-- proposals an investigation was unsure of, kept until he decides on them.
ALTER TABLE tasks ADD COLUMN want_space TEXT NOT NULL DEFAULT '';
CREATE TABLE investigation_proposals (
  decision_id TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id     TEXT NOT NULL,
  proposal    TEXT NOT NULL
);

-- Who handled a knowledge proposal and when (T-119). Older rows stay 0/'' and the page shows them as unknown.
ALTER TABLE knowledge_proposals ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE knowledge_proposals ADD COLUMN reviewer TEXT NOT NULL DEFAULT '';
-- The task a proposal came out of (a design task, or the task the PM was discussing). task_id is reused for
-- the knowledge task that commits the file, so the origin needs its own column.
ALTER TABLE knowledge_proposals ADD COLUMN origin_task TEXT NOT NULL DEFAULT '';

-- T-92: indexes for the reads behind the first screen, the bot lists and the chat lists.
-- Board list: WHERE project_id=? ORDER BY updated DESC.
CREATE INDEX IF NOT EXISTS tasks_project_updated ON tasks(project_id, updated);
-- Inbox: tasks WHERE state IN ('awaiting_approval','awaiting_merge').
CREATE INDEX IF NOT EXISTS tasks_state ON tasks(state);
-- A task's queue place counts the open tasks ahead of it (queuePosCol); this index holds only open tasks.
CREATE INDEX IF NOT EXISTS tasks_open_queue ON tasks(project_id, queue_pos, id)
  WHERE kind<>'parent' AND state NOT IN ('done','canceled');
-- Unread count: messages after the last read seq in one conversation.
CREATE INDEX IF NOT EXISTS messages_conversation_seq ON messages(conversation_id, seq);
-- Slots in use and the runs holding them: runs WHERE space_id=? AND state='running'.
CREATE INDEX IF NOT EXISTS runs_space_state ON runs(space_id, state);
-- Bot lists: WHERE project_id=? ORDER BY project_id, position, id.
CREATE INDEX IF NOT EXISTS bots_project_position ON bots(project_id, position, id);
