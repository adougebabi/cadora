-- Thinking effort per API engine instance: "off", "auto" (the model's default) or one of the model's levels
-- (pricing table). It replaces the on/off thinking switch: on becomes "auto", off stays "off". The thinking
-- column is kept in step (effort <> 'off'), so running this again changes nothing.
ALTER TABLE api_engine_instances ADD COLUMN effort TEXT NOT NULL DEFAULT 'off';
UPDATE api_engine_instances SET effort = 'auto' WHERE thinking = 1 AND effort = 'off';
