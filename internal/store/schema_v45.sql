-- Retire the CLI engines' API settings and synthetic quota accounts.
-- Keep task history and the standalone API engine's configuration intact.
DELETE FROM config WHERE key = 'engine_api';
DELETE FROM engine_accounts WHERE engine IN ('Claude Code API', 'Codex API', 'Antigravity API');
