package store

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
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
	// Criteria nothing proved (no check, and the AI verify bot could not say): listed after the checks so the
	// person sees exactly what was not looked at.
	for _, id := range v.Unverified {
		desc := id
		for _, cr := range t.Criteria {
			if cr.ID == id && strings.TrimSpace(cr.Text) != "" {
				desc = id + "：" + strings.TrimSpace(cr.Text)
				break
			}
		}
		if covered(checks, id) {
			continue // the AI verify bot's own row already says why
		}
		a.Items = append(a.Items, model.AcceptanceItem{No: len(a.Items) + 1, ID: id, Description: desc, Status: "unverified", Criteria: []string{id},
			Reason: "没有对应的检查，验收 bot 也没有确认"})
	}
	a.Unverified = len(v.Unverified)
	a.Total = len(a.Items)
	a.Current = a.Total
	return a
}

func covered(checks []flow.CheckResult, criterion string) bool {
	for _, c := range checks {
		if slices.Contains(c.Criteria, criterion) {
			return true
		}
	}
	return false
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
		if c.AI {
			return "验收 bot 判断 " + strings.Join(parts, "；")
		}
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
		if !it.Passed && it.Status != "baseline_fail" && it.Status != "unverified" {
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

// startAcceptance opens a running record and posts the group's live verification progress row (T-330).
func startAcceptance(tx *sql.Tx, now int64, projectID, taskID, runID, botID, spaceName string, attempt int) error {
	author := botAuthor(botID)
	var speaker string
	err := tx.QueryRow(`SELECT m.author FROM task_waits w JOIN messages m ON m.id=w.message_id
		WHERE w.task_id=? LIMIT 1`, taskID).Scan(&speaker)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err == nil {
		if _, err := tx.Exec("DELETE FROM task_waits WHERE task_id=?", taskID); err != nil {
			return err
		}
		if speaker != author {
			if err := say(tx, now, projectID, speaker, chatLine{TaskID: taskID, Text: taskID + " 已继续运行，我会跟进进度"}); err != nil {
				return err
			}
		}
	}
	if err := stopAcceptanceProgress(tx, now, taskID, ""); err != nil {
		return err
	}
	summary := "准备验收"
	if attempt > 1 {
		summary = fmt.Sprintf("准备验收（第 %d 次尝试）", attempt)
	}
	a := &model.AcceptanceResult{
		RunID:     runID,
		SpaceName: spaceName,
		State:     "running",
		Summary:   summary,
		StartedAt: now,
	}
	card := *a
	body := map[string]any{
		"taskId":           taskID,
		"phase":            "progress",
		"headline":         fmt.Sprintf("正在验收 %s", taskID),
		"acceptanceResult": card,
	}
	msg, err := insertMessage(tx, now, "group:"+projectID, author, "result", body)
	if err != nil {
		return err
	}
	a.MessageID = msg.ID
	return saveAcceptance(tx, taskID, a)
}

// acceptanceProgress records which check a verify run is on, and its description when provided.
func acceptanceProgress(tx *sql.Tx, runID string, current, total int, text string) error {
	var taskID, kind string
	if err := tx.QueryRow("SELECT task_id, kind FROM runs WHERE id=?", runID).Scan(&taskID, &kind); err != nil || kind != "verify" {
		return nil
	}
	a := loadAcceptance(tx, taskID)
	if a == nil || a.RunID != runID || a.State != "running" || total <= 0 || current < 0 {
		return nil
	}
	a.Current, a.Total = min(current, total), total
	if s := strings.TrimSpace(text); s != "" {
		a.Summary = truncate(s, 80)
	}
	return saveAcceptance(tx, taskID, a)
}

// acceptanceActivity updates the running verification progress row's current step description.
func acceptanceActivity(tx *sql.Tx, runID, text string) error {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	var taskID, kind string
	if err := tx.QueryRow("SELECT task_id, kind FROM runs WHERE id=?", runID).Scan(&taskID, &kind); err != nil || kind != "verify" {
		return nil
	}
	a := loadAcceptance(tx, taskID)
	if a == nil || a.RunID != runID || a.State != "running" {
		return nil
	}
	a.Summary = truncate(text, 80)
	return saveAcceptance(tx, taskID, a)
}

// replaceAcceptanceCard replaces the in-progress verification message in place with the final result card,
// or inserts a new card when there was no progress row (e.g. a run started before T-330).
func replaceAcceptanceCard(tx *sql.Tx, now int64, group, author, msgID string, body map[string]any) (model.Message, error) {
	if msgID != "" {
		var conv string
		var at int64
		err := tx.QueryRow("SELECT conversation_id, at FROM messages WHERE id=? AND kind='result'", msgID).Scan(&conv, &at)
		if err == nil && conv == group {
			if author == "system" && strings.HasPrefix(conv, "group:") {
				author = "pm"
			}
			formatPMBody(author, "result", body)
			m := model.Message{ID: msgID, ConversationID: conv, Author: author, Kind: "result", At: at, Body: body}
			voice(newSpeakers(tx), &m)
			if _, err := tx.Exec("UPDATE messages SET author=?, body=? WHERE id=?", author, encodeJSON(m.Body), msgID); err != nil {
				return model.Message{}, err
			}
			return m, nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return model.Message{}, err
		}
	}
	return insertMessage(tx, now, group, author, "result", body)
}

// stopAcceptanceProgress removes an unfinished verification progress row from the group chat when the
// run is canceled, lost, skipped or superseded without producing a verification result card.
func stopAcceptanceProgress(tx *sql.Tx, now int64, taskID, runID string) error {
	a := loadAcceptance(tx, taskID)
	if a == nil || a.State != "running" || (runID != "" && a.RunID != runID) {
		return nil
	}
	msgID := a.MessageID
	a.State = "stopped"
	a.EndedAt = now
	a.MessageID = ""
	if a.StartedAt > 0 && now >= a.StartedAt {
		a.ElapsedSec = (now - a.StartedAt) / 1000
	}
	if msgID != "" {
		if _, err := tx.Exec("DELETE FROM messages WHERE id=? AND kind='result' AND json_extract(body,'$.phase')='progress'", msgID); err != nil {
			return err
		}
	}
	return saveAcceptance(tx, taskID, a)
}

// endAcceptance closes a running record of runID with a failure that has no check items (setup broke,
// no branch to verify) and replaces any in-progress verification row with the failure card.
func endAcceptance(tx *sql.Tx, now int64, projectID, taskID, runID, botID, summary string) error {
	a := loadAcceptance(tx, taskID)
	if a == nil || a.RunID != runID {
		a = &model.AcceptanceResult{RunID: runID}
	}
	a.State, a.Summary, a.EndedAt = "failed", summary, now
	if a.StartedAt > 0 && now >= a.StartedAt {
		a.ElapsedSec = (now - a.StartedAt) / 1000
	}
	if a.MessageID != "" {
		card := *a
		card.MessageID = ""
		body := map[string]any{
			"taskId":           taskID,
			"phase":            "result",
			"outcome":          "fail",
			"headline":         firstNonEmpty(summary, "验收未能执行"),
			"acceptanceResult": card,
		}
		if _, err := replaceAcceptanceCard(tx, now, "group:"+projectID, botAuthor(botID), a.MessageID, body); err != nil {
			return err
		}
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
