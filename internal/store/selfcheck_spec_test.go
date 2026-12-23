package store

import (
	"strings"
	"testing"

	"cadora/internal/model"
)

// A dev run carries the task's own checks and kept criteria, so the space can run them before it hands
// over, and its brief lists the checks verification will run.
func TestDevSpecCarriesChecksForSelfCheck(t *testing.T) {
	s, sp := schedSetup(t)
	task, err := s.CreateTask("demo", NewTask{Title: "问候", Bot: "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当打开 greeting.txt 时，应看到 hi", Keep: true}},
		Checks:   []model.Check{{ID: "c1", Run: "grep -q hi greeting.txt", Criteria: []string{"C1"}}}})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != task.ID || run.Kind != "dev" {
		t.Fatalf("dev run = %+v, %v", run, err)
	}
	if len(run.Checks) != 1 || run.Checks[0].ID != "c1" || len(run.Keep) != 1 || run.Keep[0].ID != "C1" {
		t.Fatalf("checks=%+v keep=%+v", run.Checks, run.Keep)
	}
	if !strings.Contains(run.Brief, "## 验收会跑的检查") || !strings.Contains(run.Brief, "grep -q hi greeting.txt") {
		t.Fatalf("brief does not list the checks:\n%s", run.Brief)
	}
}
