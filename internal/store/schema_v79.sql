-- T-800: check every stored task's project against what is known about where it came from, and mark the
-- ones that cannot be told apart as 「未知」.
--
-- tasks.project_id exists since v1 and every way of creating a task writes the requesting project, so no
-- column is added. It is NOT NULL with a foreign key, so an unknown owner needs a row to point at: a
-- reserved project '未知' (project ids are lowercase slugs, it can never name a real one), created only
-- when some task needs it. Reads filter by project_id, so its tasks show up and count in no project; the
-- code leaves the row out of every list of projects and never dispatches its queued runs.
--
-- Evidence, per task:
--   project  the conversation the request came from (origin_conv pm:/group:; a sub-task or design task
--            without one takes its parent's, or that of the dev task waiting for it), and the project of
--            the knowledge proposal a knowledge task writes
--   repo     the repository its runs worked in (runs.spec.repo.url), when some project uses it
-- The recorded project stays when nothing contradicts it. Otherwise the one project that fits all the
-- evidence takes the task; none or several: 「未知」. Bots are no evidence, tasks are reassigned freely.
--
-- Running this again changes nothing: the evidence is the same, and a corrected project fits it.
-- task_project_backfill records what was changed and from which project.
CREATE TABLE IF NOT EXISTS task_project_backfill (
  task_id      TEXT PRIMARY KEY,
  from_project TEXT NOT NULL,
  to_project   TEXT NOT NULL,
  evidence     TEXT NOT NULL,
  at           INTEGER NOT NULL
);

DROP TABLE IF EXISTS temp.t800_evidence;
DROP TABLE IF EXISTS temp.t800_owner;
CREATE TEMP TABLE t800_evidence (task_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (task_id, kind, value));
CREATE TEMP TABLE t800_owner (task_id TEXT PRIMARY KEY, was TEXT NOT NULL, owner TEXT NOT NULL);

INSERT OR IGNORE INTO t800_evidence
SELECT task_id, 'project', substr(conv, instr(conv, ':') + 1) FROM (
  SELECT id AS task_id, origin_conv AS conv FROM tasks
  UNION ALL
  SELECT t.id, p.origin_conv FROM tasks t JOIN tasks p ON p.id = t.parent_id WHERE t.origin_conv = ''
  UNION ALL
  SELECT d.id, x.origin_conv
  FROM tasks x JOIN json_each(CASE WHEN json_valid(x.deps) THEN x.deps ELSE '[]' END) dep JOIN tasks d ON d.id = dep.value
  WHERE d.kind = 'design' AND d.origin_conv = '' AND x.origin_conv <> ''
) WHERE conv LIKE 'pm:_%' OR conv LIKE 'group:_%';

INSERT OR IGNORE INTO t800_evidence
SELECT t.id, 'project', k.project_id FROM knowledge_proposals k JOIN tasks t ON t.id = k.task_id AND t.kind = 'knowledge';

INSERT OR IGNORE INTO t800_evidence
SELECT task_id, 'repo', url FROM (
  SELECT task_id, json_extract(CASE WHEN json_valid(spec) THEN spec ELSE '{}' END, '$.repo.url') AS url FROM runs
) WHERE url IN (SELECT repo FROM projects WHERE repo <> '');

INSERT INTO t800_owner
WITH fit AS (
  SELECT e.task_id, p.id AS project FROM t800_evidence e
  JOIN projects p ON p.id <> '未知' AND ((e.kind = 'project' AND p.id = e.value) OR (e.kind = 'repo' AND p.repo = e.value))
  GROUP BY e.task_id, p.id
  HAVING count(*) = (SELECT count(*) FROM t800_evidence a WHERE a.task_id = e.task_id)
), fits AS (
  SELECT task_id, count(*) AS n, min(project) AS project FROM fit GROUP BY task_id
)
SELECT t.id, t.project_id, CASE
  WHEN NOT EXISTS (SELECT 1 FROM t800_evidence e WHERE e.task_id = t.id)
    THEN coalesce((SELECT p.id FROM projects p WHERE p.id = t.project_id), '未知')
  WHEN EXISTS (SELECT 1 FROM fit WHERE fit.task_id = t.id AND fit.project = t.project_id) THEN t.project_id
  WHEN fits.n = 1 THEN fits.project
  ELSE '未知' END
FROM tasks t LEFT JOIN fits ON fits.task_id = t.id;

DELETE FROM t800_owner WHERE was = owner;

INSERT INTO projects(id, name, repo, target_branch, settings, created)
SELECT '未知', '归属未知', '', '', '{}', 0
WHERE EXISTS (SELECT 1 FROM t800_owner WHERE owner = '未知') AND NOT EXISTS (SELECT 1 FROM projects WHERE id = '未知');

INSERT OR REPLACE INTO task_project_backfill(task_id, from_project, to_project, evidence, at)
SELECT o.task_id, o.was, o.owner,
  coalesce((SELECT group_concat(e.kind || '=' || e.value, '; ') FROM t800_evidence e WHERE e.task_id = o.task_id), ''),
  unixepoch() * 1000
FROM t800_owner o;

-- A container's title is unique in its project: one that would meet its namesake gets its number added.
UPDATE tasks SET title = title || '（' || id || '）'
WHERE kind = 'parent' AND id IN (SELECT task_id FROM t800_owner) AND EXISTS (
  SELECT 1 FROM tasks x LEFT JOIN t800_owner xo ON xo.task_id = x.id
  WHERE x.kind = 'parent' AND x.id <> tasks.id AND x.title = tasks.title
    AND (SELECT owner FROM t800_owner WHERE task_id = tasks.id) IN (x.project_id, xo.owner));

UPDATE tasks SET project_id = (SELECT owner FROM t800_owner WHERE task_id = tasks.id)
WHERE id IN (SELECT task_id FROM t800_owner);

-- An open task goes to a bot of its own project with the same role, back in the pool ('' when there is
-- none); a finished one keeps the bot that did it.
UPDATE tasks SET bot_pinned = 0, bot_id = coalesce((
  SELECT b.id FROM bots b JOIN bots old ON old.id = tasks.bot_id AND old.role = b.role
  WHERE b.project_id = tasks.project_id AND b.enabled = 1 AND b.deleted = 0 AND b.engine_key <> ''
  ORDER BY b.position, b.id LIMIT 1), '')
WHERE id IN (SELECT task_id FROM t800_owner) AND state NOT IN ('done', 'canceled') AND bot_id <> ''
  AND NOT EXISTS (SELECT 1 FROM bots b WHERE b.id = tasks.bot_id AND b.project_id = tasks.project_id);
UPDATE runs SET bot_id = coalesce((
  SELECT b.id FROM bots b JOIN bots old ON old.id = runs.bot_id AND old.role = b.role JOIN tasks t ON t.id = runs.task_id
  WHERE b.project_id = t.project_id AND b.enabled = 1 AND b.deleted = 0 AND b.engine_key <> ''
  ORDER BY b.position, b.id LIMIT 1), '')
WHERE state = 'queued' AND bot_id <> '' AND task_id IN (SELECT task_id FROM t800_owner)
  AND NOT EXISTS (SELECT 1 FROM bots b JOIN tasks t ON t.id = runs.task_id WHERE b.id = runs.bot_id AND b.project_id = t.project_id);

-- Not started anywhere yet: it will start from its own project's target branch.
UPDATE tasks SET target_branch = (SELECT target_branch FROM projects WHERE id = tasks.project_id)
WHERE id IN (SELECT task_id FROM t800_owner WHERE owner <> '未知') AND state NOT IN ('done', 'canceled')
  AND NOT EXISTS (SELECT 1 FROM t800_evidence e WHERE e.task_id = tasks.id AND e.kind = 'repo');

-- An open container only counts tasks of its own project.
UPDATE tasks SET parent_id = '' WHERE parent_id <> ''
  AND (id IN (SELECT task_id FROM t800_owner) OR parent_id IN (SELECT task_id FROM t800_owner))
  AND EXISTS (SELECT 1 FROM tasks p WHERE p.id = tasks.parent_id AND p.project_id <> tasks.project_id AND p.state NOT IN ('done', 'canceled'));

-- What hangs on the task goes with it. Chat messages stay in the chat they were said in.
UPDATE OR IGNORE decisions SET project_id = (SELECT owner FROM t800_owner o WHERE o.task_id = decisions.task_id)
WHERE task_id IN (SELECT task_id FROM t800_owner);
UPDATE debts SET project_id = (SELECT owner FROM t800_owner o WHERE o.task_id = debts.task_id)
WHERE task_id IN (SELECT task_id FROM t800_owner);
UPDATE messages SET project_id = (SELECT owner FROM t800_owner o WHERE 'task:' || o.task_id = messages.conversation_id)
WHERE conversation_id IN (SELECT 'task:' || task_id FROM t800_owner);

DROP TABLE t800_evidence;
DROP TABLE t800_owner;

-- T-805: local records for Cadora issue submissions.
CREATE TABLE IF NOT EXISTS cadora_issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  area TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '{}',
  task_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL,
  repo TEXT NOT NULL,
  state TEXT NOT NULL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  issue_number INTEGER NOT NULL DEFAULT 0,
  issue_url TEXT NOT NULL DEFAULT '',
  issue_state TEXT NOT NULL DEFAULT '',
  state_reason TEXT NOT NULL DEFAULT '',
  synced_at INTEGER NOT NULL DEFAULT 0,
  sync_error TEXT NOT NULL DEFAULT '',
  error_code TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  error_raw TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  report_count INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cadora_issues_project_created ON cadora_issues(project_id, created);
CREATE INDEX IF NOT EXISTS cadora_issues_project_fingerprint ON cadora_issues(project_id, fingerprint);
