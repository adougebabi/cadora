-- Schema v17: images pasted, dropped or picked in chat are stored as their own objects. A message keeps only
-- their ids (body.images); the bytes live on disk and are served from /api/v1/images/{id}.
CREATE TABLE images (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  message_id      TEXT NOT NULL DEFAULT '',
  name            TEXT NOT NULL,
  mime            TEXT NOT NULL,
  path            TEXT NOT NULL,
  sha256          TEXT NOT NULL,
  size            INTEGER NOT NULL,
  width           INTEGER NOT NULL DEFAULT 0,
  height          INTEGER NOT NULL DEFAULT 0,
  created         INTEGER NOT NULL
);
CREATE INDEX images_message ON images(message_id);
