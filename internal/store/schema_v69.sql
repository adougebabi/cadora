-- Inbox items the person has marked read (「全部标为已读」). Keyed like inbox_dismissed; the item stays in the inbox.
CREATE TABLE IF NOT EXISTS inbox_reads (
  item_key TEXT PRIMARY KEY,
  at       INTEGER NOT NULL
);
