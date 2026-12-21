package store

import (
	"database/sql"
	"slices"

	"cadora/internal/model"
)

// Task flags (tasks.flags, a JSON array of strings) mark states a task is in besides its state column, such
// as waiting for PM's triage (triage.go) or for PM's merge sign-off (merge_signoff.go).

func hasFlag(t *model.Task, f string) bool { return slices.Contains(t.Flags, f) }

func addFlags(tx *sql.Tx, taskID string, flags ...string) error {
	for _, f := range flags {
		if _, err := tx.Exec(`UPDATE tasks SET flags=json_insert(flags,'$[#]',?) WHERE id=?
			AND NOT EXISTS(SELECT 1 FROM json_each(tasks.flags) WHERE value=?)`, f, taskID, f); err != nil {
			return err
		}
	}
	return nil
}

func removeFlag(tx *sql.Tx, taskID, f string) error {
	_, err := tx.Exec(`UPDATE tasks SET flags=COALESCE((SELECT json_group_array(value) FROM json_each(tasks.flags) WHERE value<>?),'[]') WHERE id=?`, f, taskID)
	return err
}
