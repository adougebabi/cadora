package store

import (
	"database/sql"
	"strings"
)

// NoteForNextRun hands the task's next run a note from the person (via PM): it becomes the report the
// bot reads first, after whatever the last failure said.
func (s *Store) NoteForNextRun(taskID, note string) error {
	note = strings.TrimSpace(note)
	if note == "" {
		return nil
	}
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		report := "他的补充要求：" + note
		if prev := strings.TrimSpace(t.LastReport); prev != "" {
			report += "\n\n上一次的情况：\n" + prev
		}
		_, err = tx.Exec("UPDATE tasks SET last_report=? WHERE id=?", truncate(report, 4000), taskID)
		return err
	})
}
