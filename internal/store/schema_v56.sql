-- Model tiers (T-tiers): each bot's model and thinking effort for small, medium and large work.
ALTER TABLE bots ADD COLUMN tiers TEXT NOT NULL DEFAULT '{}';
