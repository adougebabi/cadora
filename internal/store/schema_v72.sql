-- Keep each answer with the plan version the user was responding to.
CREATE TABLE IF NOT EXISTS plan_answers (
  id INTEGER PRIMARY KEY,
  task_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  question INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  message_id TEXT UNIQUE,
  FOREIGN KEY (task_id, version) REFERENCES plans(task_id, version) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS plan_answers_task ON plan_answers(task_id, id);

-- Previously submitted card feedback was stored on the plan version itself.
INSERT INTO plan_answers(task_id, version, text)
SELECT p.task_id, p.version, p.feedback
FROM plans p JOIN tasks t ON t.id=p.task_id
WHERE trim(p.feedback)<>'' AND t.state IN ('awaiting_approval','ready','designing','parked')
  AND NOT EXISTS (SELECT 1 FROM plan_answers a WHERE a.task_id=p.task_id AND a.version=p.version
    AND a.question=0 AND a.message_id IS NULL AND a.text=p.feedback);
