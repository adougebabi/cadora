package store

import (
	"database/sql"
	"strings"
)

// Cases the AI verify bot found uncovered (flow.StatusGap): they do not hold the task back. They are kept as
// open debts ("缺用例：…") and PM is told once per verification (report key "gaps:<run>"): it decides whether
// to tell the person or add the cases itself.

const (
	gapDebtPrefix = "缺用例："
	flagGaps      = "pm_gaps:" // + the verify run that found them
)

// reportGaps records the gaps of a verify run and flags the task for PM.
func (f *flowTx) reportGaps(runID string, gaps []string) error {
	n := 0
	for _, g := range gaps {
		if g = strings.TrimSpace(g); g != "" {
			if err := f.debt(gapDebtPrefix + g); err != nil {
				return err
			}
			n++
		}
	}
	if n == 0 {
		return nil
	}
	if err := removeGapFlags(f.tx, f.t.ID, f.t.Flags); err != nil {
		return err
	}
	return addFlags(f.tx, f.t.ID, flagGaps+runID)
}

func removeGapFlags(tx *sql.Tx, taskID string, flags []string) error {
	for _, fl := range flags {
		if strings.HasPrefix(fl, flagGaps) {
			if err := removeFlag(tx, taskID, fl); err != nil {
				return err
			}
		}
	}
	return nil
}

// pendingGapReports: tasks whose last verification found uncovered cases PM has not looked at.
func (s *Store) pendingGapReports() ([]Report, error) {
	rows, err := s.db.Query(`SELECT t.id, t.project_id, t.reported, substr(f.value, length(?)+1) FROM tasks t, json_each(t.flags) f
		WHERE f.value LIKE ?||'%' AND t.state NOT IN ('canceled') ORDER BY t.updated`, flagGaps, flagGaps)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Report
	for rows.Next() {
		var r Report
		var reported, run string
		if err := rows.Scan(&r.TaskID, &r.ProjectID, &reported, &run); err != nil {
			return nil, err
		}
		r.Key = "gaps:" + run
		if r.Key == reported {
			continue
		}
		r.Conversation = "pm:" + r.ProjectID
		out = append(out, r)
	}
	return out, rows.Err()
}

// TaskGaps are the open uncovered-case debts of a task, without the prefix.
func (s *Store) TaskGaps(taskID string) ([]string, error) {
	rows, err := s.db.Query("SELECT text FROM debts WHERE task_id=? AND state='open' AND text LIKE ? ORDER BY created", taskID, "%"+gapDebtPrefix+"%")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return nil, err
		}
		if _, g, ok := strings.Cut(text, gapDebtPrefix); ok {
			out = append(out, g)
		}
	}
	return out, rows.Err()
}

// FinishGaps ends PM's look at a task's gaps: the flag goes, the debts stay open until someone covers them.
func (s *Store) FinishGaps(taskID string) error {
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		return removeGapFlags(tx, taskID, t.Flags)
	})
}
