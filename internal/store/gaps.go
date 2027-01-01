package store

import "strings"

// Cases the AI verify bot found uncovered (flow.StatusGap) do not hold the task back, and nothing is started
// for them: they are kept as open debts ("缺用例：…") the person can read. PM used to get them and open a task
// per find; each of those was verified, had gaps of its own and opened the next, until nothing else ran
// (2027-01-01). What a task has to show is its use case.

const gapDebtPrefix = "缺用例："

// reportGaps records the gaps of a verify run.
func (f *flowTx) reportGaps(gaps []string) error {
	for _, g := range gaps {
		if g = strings.TrimSpace(g); g != "" {
			if err := f.debt(gapDebtPrefix + g); err != nil {
				return err
			}
		}
	}
	return nil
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
