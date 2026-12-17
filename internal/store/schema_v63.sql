-- Keep engine bindings separate from bots.space_id, which tracks the last worker.
ALTER TABLE bots ADD COLUMN engine_space_id TEXT;

WITH recent_spaces AS MATERIALIZED (
    SELECT r.bot_id, r.space_id,
           ROW_NUMBER() OVER (PARTITION BY r.bot_id ORDER BY r.started DESC, r.created DESC, r.rowid DESC) AS rank
    FROM runs r JOIN spaces s ON s.id = r.space_id
)
UPDATE bots
SET engine_space_id = COALESCE(
    (SELECT space_id FROM recent_spaces WHERE bot_id = bots.id AND rank = 1),
    (SELECT id FROM spaces ORDER BY rowid LIMIT 1)
)
WHERE engine_space_id IS NULL AND (engine_key <> '' OR engine <> '');
