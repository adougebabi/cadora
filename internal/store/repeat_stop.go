package store

import (
	"regexp"
	"strings"

	"cadora/internal/engine"
)

// ---------- blind retries (8a, 8b) ----------
//
// A step that fails twice in a row for the same reason, or fails because the engine refused a tool, will
// fail the same way again: a retry only burns a slot and he ends up pressing "retry" on a bug. Such a stop
// goes to PM (triage kind repeat_failure / tool_blocked): PM finds the cause, opens a fix task and lets
// the task wait for it (task_action wait). When it happens again after PM had it, he gets the card.

const (
	stopRepeat      = "repeat_failure"
	stopToolBlocked = "tool_blocked"
)

// repeatStopSteps are the steps whose failures are compared (verification has its own, per criterion).
var repeatStopSteps = map[string]bool{"dev": true, "design": true, "plan": true, "investigate": true}

var (
	fpLabel  = regexp.MustCompile(`^[^：:\n]{1,12}[：:]\s*`)
	fpIDs    = regexp.MustCompile(`\b[A-Z]{1,3}-\d+\b|\b[0-9a-f]{7,40}\b|\d+(\.\d+)?`)
	fpSpaces = regexp.MustCompile(`\s+`)
)

// failureFingerprint is a failure report with the parts that change between runs (task, run and commit
// ids, numbers, times, the step label in front) taken out, so two reports of the same failure compare equal.
func failureFingerprint(report string) string {
	s := strings.TrimSpace(report)
	for range 2 {
		s = fpLabel.ReplaceAllString(s, "")
	}
	s = fpIDs.ReplaceAllString(s, "#")
	s = strings.ToLower(fpSpaces.ReplaceAllString(s, " "))
	if r := []rune(s); len(r) > 240 {
		s = string(r[:240])
	}
	return strings.TrimSpace(s)
}

// sameFailure: report repeats the task's previous failure report.
func sameFailure(report, previous string) bool {
	a, b := failureFingerprint(report), failureFingerprint(previous)
	return a != "" && a == b
}

// deniedTools returns the refused tool calls the space noted in a run summary ("" when none).
func deniedTools(summary string) string {
	_, after, ok := strings.Cut(summary, engine.DeniedMark)
	if !ok {
		return ""
	}
	line, _, _ := strings.Cut(after, "\n")
	return strings.TrimSpace(line)
}

// stopsGoToPM: PM watches the projects and takes stops before he is asked (off in tests that drive the
// flow without PM, where the card comes at once as before).
func (f *flowTx) stopsGoToPM() bool { return f.s != nil && f.s.PMTriagesStops }

// repeatStop stops a step that failed the same way as last time instead of retrying it. It reports
// whether it stopped the task (the caller then does nothing more).
func (f *flowTx) repeatStop(report, from string) (bool, error) {
	if !repeatStopSteps[from] || !f.stopsGoToPM() || !sameFailure(report, f.t.LastReport) {
		return false, nil
	}
	return true, f.stopForPM(stopRepeat, report, "连续两次因为同一个原因失败，重试不会好")
}

// toolBlocked stops a step whose engine refused tool calls and that failed (or brought no plan).
func (f *flowTx) toolBlocked(report string) (bool, error) {
	denied := deniedTools(report)
	if denied == "" || !f.stopsGoToPM() {
		return false, nil
	}
	return true, f.stopForPM(stopToolBlocked, report, "要用的工具被引擎的权限拦住了（"+truncate(denied, 120)+"），重试不会好")
}

// stopForPM parks the task with why and hands it to PM; when PM already had this kind of stop for the
// task, he gets the card.
func (f *flowTx) stopForPM(kind, report, why string) error {
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', last_report=?, parked_reason=?, updated=? WHERE id=?",
		report, truncate(why, 200), f.now, f.t.ID); err != nil {
		return err
	}
	f.t.State, f.t.LastReport, f.t.ParkedReason = "parked", report, truncate(why, 200)
	if ok, err := f.triageEngineering(kind, report); err != nil || ok {
		return err
	}
	return f.parkCard(kind, report)
}
