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
