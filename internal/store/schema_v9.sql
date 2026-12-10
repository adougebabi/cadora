-- Schema v9: server-wide settings set from the app (the PM model). One JSON value per key.
CREATE TABLE config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
