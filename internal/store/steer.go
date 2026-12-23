package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// Steering (docs: steer-plan): what he says to a bot while its run is going reaches that run, not only the
// next one. Claude Code takes more input while it works (stream-json input; checked on 2.1.327: a message
// sent during a tool call is handled in the same turn). The text waits in run_steers until the run's next
// progress report, which hands it to the space; a run that has stopped taking input reports it back
// (steer_missed) and it becomes a note for the next run. Verification never takes it: it judges on its own.

// MaxSteersPerRun caps how often one run is steered: more than that is a different task.
const MaxSteersPerRun = 5

// Why a steer did not reach the running run (SteerResult.Reason).
const (
	SteerNotRunning = "not_running" // no run of the task is going (or only verification)
	SteerEngine     = "engine"      // its engine cannot take input while it works
	SteerLimit      = "limit"       // MaxSteersPerRun reached
)

// SteerResult: RunID is the run that will see the text; otherwise Reason says why not.
type SteerResult struct {
	RunID  string
	Reason string
}

// steerEngine reports whether an engine takes input while it works.
func steerEngine(key string) bool {
	switch key {
	case "claude", "codex", "antigravity", "api":
		return true
	}
	return false
}

// SteerTask hands text to the task's running run when it can take it. When it cannot, nothing is stored
// and the caller falls back to a note for the next run.
func (s *Store) SteerTask(taskID, text, by string) (SteerResult, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return SteerResult{}, fail(400, "INVALID", "nothing to say")
	}
	var out SteerResult
	err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		var runID, key string
		err := tx.QueryRow(`SELECT id, COALESCE(json_extract(spec,'$.engine.key'),'') FROM runs
			WHERE task_id=? AND state='running' AND kind IN ('dev','design','plan','investigate') ORDER BY started DESC LIMIT 1`, taskID).Scan(&runID, &key)
		if errors.Is(err, sql.ErrNoRows) {
			out.Reason = SteerNotRunning
			return nil
		}
		if err != nil {
			return err
		}
		if !steerEngine(key) {
			out.Reason = SteerEngine
			return nil
		}
		var n int
		tx.QueryRow("SELECT COUNT(*) FROM run_steers WHERE run_id=?", runID).Scan(&n)
		if n >= MaxSteersPerRun {
			out.Reason = SteerLimit
			return nil
		}
		if _, err := tx.Exec("INSERT INTO run_steers(run_id,task_id,text,by,created) VALUES(?,?,?,?,?)", runID, taskID, text, by, s.now()); err != nil {
			return err
		}
		out.RunID = runID
		return nil
	})
	return out, err
}

// takeSteers is what was said to the run since its last report, marked as handed over.
func takeSteers(tx *sql.Tx, now int64, runID string) ([]string, error) {
	rows, err := tx.Query("SELECT id, text FROM run_steers WHERE run_id=? AND delivered=0 ORDER BY id", runID)
	if err != nil {
		return nil, err
	}
	var ids []int64
	var out []string
	for rows.Next() {
		var id int64
		var text string
		if err := rows.Scan(&id, &text); err != nil {
			rows.Close()
			return nil, err
		}
		ids, out = append(ids, id), append(out, text)
	}
	rows.Close()
	for _, id := range ids {
		if _, err := tx.Exec("UPDATE run_steers SET delivered=? WHERE id=?", now, id); err != nil {
			return nil, err
		}
	}
	return out, rows.Err()
}

// steerMissed: the run stopped taking input before the text reached it; the next run gets it as a note.
func steerMissed(tx *sql.Tx, now int64, runID, text string) error {
	if strings.TrimSpace(text) == "" {
		return nil
	}
	_, err := tx.Exec(`UPDATE tasks SET brief = brief || ?, updated=? WHERE id=(SELECT task_id FROM runs WHERE id=?)`,
		fmt.Sprintf("\n\n## 你的补充说明\n%s", strings.TrimSpace(text)), now, runID)
	return err
}
