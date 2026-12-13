package store

import "database/sql"

// Early v36 databases lack some or all of the DDL appended after release.
// SQLite supports IF NOT EXISTS for tables but not for ADD COLUMN.
func repairV37Schema(tx *sql.Tx) error {
	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS task_waits (
		task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
		cause TEXT NOT NULL,
		message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
		checks INTEGER NOT NULL DEFAULT 1,
		PRIMARY KEY(task_id, cause)
	)`); err != nil {
		return err
	}
	for _, col := range []struct{ name, definition string }{
		{"hotfix_main", "TEXT NOT NULL DEFAULT ''"},
		{"hotfix_space", "TEXT NOT NULL DEFAULT ''"},
		{"hotfix_until", "INTEGER NOT NULL DEFAULT 0"},
		{"hotfix_decision", "TEXT NOT NULL DEFAULT ''"},
	} {
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_table_info('projects') WHERE name = ? COLLATE NOCASE)`, col.name).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			if _, err := tx.Exec("ALTER TABLE projects ADD COLUMN " + col.name + " " + col.definition); err != nil {
				return err
			}
		}
	}
	return nil
}
