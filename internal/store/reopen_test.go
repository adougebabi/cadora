package store_test

import (
	"testing"

	"cadora/internal/store"
)

// Reopening a finished task puts it back in the queue for another round; only done tasks can be reopened.
func TestReopenDoneTask(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	if _, err := s.TaskAction(a.ID, "reopen"); err == nil {
		t.Fatal("a task that is not done cannot be reopened")
	}
	ver := devToVerify(t, s, sp, a.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	s.TaskAction(a.ID, "merge")
	in, _ := s.NextRun(sp)
	s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "def5678"})
	if got, _ := s.Task(a.ID); got.State != "done" {
		t.Fatalf("A = %s", got.State)
	}
	if _, err := s.TaskAction(a.ID, "retry"); err == nil {
		t.Fatal("retry still does not apply to a finished task")
	}

	got, err := s.TaskAction(a.ID, "reopen")
	if err != nil || got.State != "ready" {
		t.Fatalf("reopen: %v %+v", err, got)
	}
	run, _ := s.NextRun(sp)
	if run == nil || run.TaskID != a.ID || run.Kind != "dev" {
		t.Fatalf("a reopened task gets a dev run: %+v", run)
	}

	s.TaskAction(a.ID, "cancel")
	if _, err := s.TaskAction(a.ID, "reopen"); err == nil {
		t.Fatal("a canceled task cannot be reopened")
	}
}
