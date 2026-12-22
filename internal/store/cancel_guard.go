package store

import (
	"fmt"
	"strings"
	"time"
)

// TaskOutput lists the work a task already has (plan versions, prototypes, finished runs, changed files),
// in a few words each; empty when canceling it loses nothing. PM must not cancel such a task on its own:
// a task blocked by a bug waits for the fix instead (task_action wait).
func (s *Store) TaskOutput(id string) []string {
	var plans, protos, runs int
	var files string
	s.db.QueryRow(`SELECT
		(SELECT COUNT(*) FROM plans WHERE task_id=?),
		(SELECT COUNT(*) FROM prototypes WHERE task_id=?),
		(SELECT COUNT(*) FROM runs WHERE task_id=? AND state='succeeded' AND kind IN ('dev','design','plan','investigate')),
		COALESCE((SELECT changed_files FROM tasks WHERE id=?), '')`, id, id, id, id).Scan(&plans, &protos, &runs, &files)
	var out []string
	if plans > 0 {
		out = append(out, fmt.Sprintf("%d 版方案", plans))
	}
	if protos > 0 {
		out = append(out, fmt.Sprintf("%d 版原型", protos))
	}
	if files != "" && files != "[]" && files != "null" {
		out = append(out, "分支上的改动")
	}
	if runs > 0 && len(out) == 0 {
		out = append(out, fmt.Sprintf("%d 次做完的运行", runs))
	}
	return out
}

// UserSaid reports whether he wrote quote (at least 2 characters, spacing ignored) in one of the project's
// conversations within the last day: PM's word that he asked for something is checked, not trusted.
func (s *Store) UserSaid(projectID, quote string) bool {
	q := strings.Join(strings.Fields(quote), "")
	q = strings.Trim(q, "「」“”\"'")
	if len([]rune(q)) < 2 {
		return false
	}
	rows, err := s.db.Query(`SELECT json_extract(body,'$.text') FROM messages
		WHERE conversation_id IN (?,?) AND author='user' AND at>? AND json_type(body,'$.text')='text'`,
		"pm:"+projectID, "group:"+projectID, s.now()-(24*time.Hour).Milliseconds())
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var text string
		if rows.Scan(&text) == nil && strings.Contains(strings.Join(strings.Fields(text), ""), q) {
			return true
		}
	}
	return false
}
