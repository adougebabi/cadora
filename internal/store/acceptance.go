package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// Structured verification results (T-328). A task keeps its latest verification as one JSON record in
// tasks.acceptance: started when the verify run starts, filled with progress while it runs, with one item
// per check when it ends, and with the rework or merge that followed. The verify bot's result card carries
// a copy (body.acceptanceResult) that is kept in step, and the group lines are worded from it. Nothing
// here decides the flow: a missing or broken record only means the UI shows the old summary line.

// buildAcceptance turns a finished verify run's checks into the structured result.
func buildAcceptance(t *model.Task, runID string, started, now int64, checks []flow.CheckResult, v flow.Verdict) model.AcceptanceResult {
	a := model.AcceptanceResult{RunID: runID, State: "failed", Summary: v.Summary, StartedAt: started, EndedAt: now, Items: []model.AcceptanceItem{}}
	if v.Passed {
		a.State = "passed"
	}
	if started > 0 && now >= started {
		a.ElapsedSec = (now - started) / 1000
	}
	for i, c := range checks {
		passed := c.Status == "pass" || c.Status == "skip"
		item := model.AcceptanceItem{No: i + 1, ID: c.ID, Description: describeCheck(t, c), Passed: passed, Status: c.Status, Criteria: c.Criteria}
		if !passed {
			item.Reason = checkFailReason(c)
		}
		a.Items = append(a.Items, item)
	}
	a.Total = len(a.Items)
	a.Current = a.Total
	return a
}

// describeCheck says what a check verifies: the acceptance criteria it covers, else what it runs.
func describeCheck(t *model.Task, c flow.CheckResult) string {
	var parts []string
	for _, id := range c.Criteria {
		text := id
		for _, cr := range t.Criteria {
			if cr.ID == id && strings.TrimSpace(cr.Text) != "" {
				text = id + "：" + strings.TrimSpace(cr.Text)
				break
			}
		}
		parts = append(parts, text)
	}
	if len(parts) > 0 {
		return strings.Join(parts, "；")
	}
	for _, ck := range t.Checks {
		if ck.ID != c.ID {
			continue
		}
		switch {
		case ck.HTTP != nil && ck.HTTP.URL != "":
			return "请求 " + ck.HTTP.URL
		case strings.TrimSpace(ck.Run) != "":
			return "运行 " + truncate(ck.Run, 80)
		}
	}
	switch {
	case strings.HasPrefix(c.ID, "setup-"), strings.HasPrefix(c.ID, "service-"):
		return firstNonEmpty(c.Summary, "准备验收环境")
	}
	return "检查 " + c.ID
}

func checkFailReason(c flow.CheckResult) string {
	if c.Status == "baseline_fail" {
		return "目标分支上本来就不通过，与这次改动无关"
	}
	if s := strings.TrimSpace(c.Summary); s != "" {
		return truncate(s, 300)
	}
	if line := strings.TrimSpace(lastLineOf(c.Output)); line != "" {
		return truncate(line, 300)
	}
	if c.Status == "error" {
		return "检查没能运行"
	}
	return "退出码非 0"
}

func lastLineOf(s string) string {
	lines := strings.Split(strings.TrimRight(s, "\n"), "\n")
	return lines[len(lines)-1]
}

// tally is the short count for a sentence: "5 项全部通过" or "2/5 项未通过".
func (s acceptanceTally) String() string {
	if s.total == 0 {
		return ""
	}
	if s.failed == 0 {
		return fmt.Sprintf("%d 项全部通过", s.total)
	}
	return fmt.Sprintf("%d/%d 项未通过", s.failed, s.total)
}

type acceptanceTally struct{ failed, total int }

func tallyOf(a *model.AcceptanceResult) acceptanceTally {
	var t acceptanceTally
	if a == nil {
		return t
	}
	for _, it := range a.Items {
		t.total++
		if !it.Passed && it.Status != "baseline_fail" {
			t.failed++
		}
	}
	return t
}

// loadAcceptance reads a task's stored result; nil when there is none or it cannot be read.
func loadAcceptance(q queryer, taskID string) *model.AcceptanceResult {
	var raw string
	if err := q.QueryRow("SELECT acceptance FROM tasks WHERE id=?", taskID).Scan(&raw); err != nil || strings.TrimSpace(raw) == "" {
		return nil
	}
	var a model.AcceptanceResult
	decodeJSON(raw, &a)
	if a.State == "" {
		return nil
	}
	return &a
}

// saveAcceptance stores the task's result and refreshes the copy on its result card.
func saveAcceptance(tx *sql.Tx, taskID string, a *model.AcceptanceResult) error {
	if _, err := tx.Exec("UPDATE tasks SET acceptance=? WHERE id=?", encodeJSON(a), taskID); err != nil {
		return err
	}
	if a.MessageID != "" {
		card := *a
		card.MessageID = ""
		if _, err := tx.Exec("UPDATE messages SET body=json_set(body,'$.acceptanceResult',json(?)) WHERE id=? AND json_valid(body)", encodeJSON(card), a.MessageID); err != nil {
			return err
		}
	}
	return nil
}

// startAcceptance opens a running record when a verify run starts.
func startAcceptance(tx *sql.Tx, now int64, taskID, runID string) error {
	return saveAcceptance(tx, taskID, &model.AcceptanceResult{RunID: runID, State: "running", StartedAt: now})
}

// acceptanceProgress records which check a verify run is on.
func acceptanceProgress(tx *sql.Tx, runID string, current, total int) error {
	var taskID, kind string
	if err := tx.QueryRow("SELECT task_id, kind FROM runs WHERE id=?", runID).Scan(&taskID, &kind); err != nil || kind != "verify" {
		return nil
	}
	a := loadAcceptance(tx, taskID)
	if a == nil || a.RunID != runID || a.State != "running" || total <= 0 || current < 0 {
		return nil
	}
	a.Current, a.Total = min(current, total), total
	return saveAcceptance(tx, taskID, a)
}

// endAcceptance closes a running record of runID with a failure that has no check items (setup broke,
// no branch to verify).
func endAcceptance(tx *sql.Tx, now int64, taskID, runID, summary string) error {
	a := loadAcceptance(tx, taskID)
	if a == nil || a.RunID != runID {
		a = &model.AcceptanceResult{RunID: runID}
	}
	a.State, a.Summary, a.EndedAt = "failed", summary, now
	if a.StartedAt > 0 && now >= a.StartedAt {
		a.ElapsedSec = (now - a.StartedAt) / 1000
	}
	return saveAcceptance(tx, taskID, a)
}

// acceptanceMerged adds the merge commit to the task's passed result.
func acceptanceMerged(tx *sql.Tx, taskID, sha, target string) error {
	a := loadAcceptance(tx, taskID)
	if a == nil || a.State != "passed" || sha == "" {
		return nil
	}
	a.MergeSHA, a.TargetBranch = sha, target
	return saveAcceptance(tx, taskID, a)
}

// AcceptanceResult returns the task's latest structured verification result, with the elapsed time of a
// running one up to now. A task verified before T-328 (or never) gets a record with only its summary and
// an empty state, so callers always have the old line to fall back to.
func (s *Store) AcceptanceResult(taskID string) (*model.AcceptanceResult, error) {
	var summary string
	err := s.db.QueryRow("SELECT summary FROM tasks WHERE id=?", taskID).Scan(&summary)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("task", taskID)
	}
	if err != nil {
		return nil, err
	}
	if a := s.readAcceptance(s.db, taskID); a != nil {
		return a, nil
	}
	return &model.AcceptanceResult{Summary: summary}, nil
}

// readAcceptance is loadAcceptance for readers: a running record gets its elapsed time up to now, and
// one whose run ended without reporting (lost, canceled) says so instead of running forever.
func (s *Store) readAcceptance(q queryer, taskID string) *model.AcceptanceResult {
	a := loadAcceptance(q, taskID)
	if a == nil || a.State != "running" {
		return a
	}
	var state string
	var ended int64
	q.QueryRow("SELECT state, ended FROM runs WHERE id=?", a.RunID).Scan(&state, &ended)
	now := s.now()
	if state != "" && state != "running" && state != "queued" {
		a.State = "stopped"
		if ended > 0 {
			now = ended
		}
		a.EndedAt = now
	}
	if a.StartedAt > 0 && now >= a.StartedAt {
		a.ElapsedSec = (now - a.StartedAt) / 1000
	}
	return a
}
