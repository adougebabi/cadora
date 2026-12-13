-- sqlite3 -readonly control.db < scripts/t172-audit.sql
SELECT id, kind,
  CASE
    WHEN kind = '' THEN 'kind'
    WHEN author = '' THEN 'author'
    WHEN NOT json_valid(body) THEN 'body'
    WHEN kind IN ('text','event') AND json_type(body,'$.text') IS NOT 'text' THEN 'text'
    WHEN kind = 'dispatch' AND json_type(body,'$.to') IS NOT 'text' THEN 'to'
  END AS missing
FROM messages
WHERE conversation_id = 'group:cadora' AND missing IS NOT NULL
ORDER BY seq;
