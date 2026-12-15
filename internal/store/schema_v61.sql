-- T-444: quoted replies in group chat and PM chat. The id of the message a person's reply quotes, '' for none.
-- The quoted message may later be gone; the app then shows「原消息不可用」.
ALTER TABLE messages ADD COLUMN reply_to TEXT NOT NULL DEFAULT '';
