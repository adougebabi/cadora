package store

import (
	"strings"
	"testing"
)

// A prototype the DOM check found a double scrollbar in goes straight back to the design bot once, without
// the person seeing it; the next version reaches the person with the findings in its note.
func TestPrototypeWithDomIssuesGoesBackOnce(t *testing.T) {
	s, sp := schedSetup(t)
	if _, err := s.SaveSettings("demo", []byte(`{"designMode":"prototype"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddBot("demo", "design", "Designer", "claude"); err != nil {
		t.Fatal(err)
	}
	_, design := designTask(t, s, "空间页改版", "新页面")
	issues := []string{"原型 375px 双滚动条（div.overflow-y-auto 在 页面 里也能滚）"}
	finish := func() {
		t.Helper()
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.TaskID != design {
			t.Fatalf("design run: %v %+v", err, run)
		}
		if err := s.FinishRun(sp, run.RunID, RunResult{Outcome: "succeeded", Summary: "原型做好了", PrototypeArtifact: "A-html", DomIssues: issues}); err != nil {
			t.Fatal(err)
		}
	}
	cards := func() int {
		ms, _ := s.Messages("pm:demo")
		n := 0
		for _, m := range ms {
			if m.Kind == "prototype" {
				n++
			}
		}
		return n
	}

	finish()
	task, _ := s.Task(design)
	if task.State != "ready" || cards() != 0 {
		t.Fatalf("sent back without a card: state=%s cards=%d", task.State, cards())
	}
	var state, feedback string
	s.db.QueryRow("SELECT state, feedback FROM prototypes WHERE task_id=? ORDER BY version DESC LIMIT 1", design).Scan(&state, &feedback)
	if state != "rejected" || !strings.HasPrefix(feedback, domReturnNote) || !strings.Contains(feedback, "双滚动条") {
		t.Fatalf("prototype: %s %q", state, feedback)
	}

	finish()
	task, _ = s.Task(design)
	if task.State != "awaiting_approval" || cards() != 1 || !strings.Contains(task.Summary, "自动检查") {
		t.Fatalf("second version reaches the person: state=%s cards=%d summary=%q", task.State, cards(), task.Summary)
	}
}
