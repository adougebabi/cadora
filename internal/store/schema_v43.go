package store

import (
	"database/sql"
	"strings"
)

// v36Leftovers are the columns appended to schema_v36.sql after it shipped.
// schema_v43.sql recreates task_waits; this adds whichever columns are missing.
var v36Leftovers = []struct{ name, definition string }{
	{"hotfix_main", "TEXT NOT NULL DEFAULT ''"},
	{"hotfix_space", "TEXT NOT NULL DEFAULT ''"},
	{"hotfix_until", "INTEGER NOT NULL DEFAULT 0"},
	{"hotfix_decision", "TEXT NOT NULL DEFAULT ''"},
}

func repairV36Leftovers(tx *sql.Tx) error {
	for _, col := range v36Leftovers {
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

// repairedByV43 reports whether v43 will add key, so a database between v36
// and v42 that lacks it is upgraded instead of refused at startup.
func repairedByV43(version int, key schemaKey) bool {
	if version < 36 || version >= 43 {
		return false
	}
	return key.table == "task_waits" || key.table == "projects" && strings.HasPrefix(key.column, "hotfix_")
}
