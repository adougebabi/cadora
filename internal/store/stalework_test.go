package store_test

import (
	"reflect"
	"sort"
	"testing"

	"cadora/internal/store"
)

// TestStaleWork: a task still going keeps only its latest run's worktree; a canceled task keeps none;
// directories of runs the control plane does not know are left to the space's age limit.
func TestStaleWork(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Brief: "", Bot: "demo-dev-1"})
	dev, _ := s.NextRun(sp)
	if err := s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Commits: 1, HeadSHA: "abc"}); err != nil {
		t.Fatal(err)
	}
	verify, _ := s.NextRun(sp) // the verify run queued after the dev run
	if verify == nil || verify.Kind != "verify" {
		t.Fatalf("verify = %+v", verify)
	}
	names := []string{dev.RunID, verify.RunID, verify.RunID + "-base", "R-unknown"}
	got, err := s.StaleWork(names)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, []string{dev.RunID}) {
		t.Fatalf("while going: %v", got)
	}
	if _, err := s.TaskAction(task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	got, _ = s.StaleWork(names)
	sort.Strings(got)
	want := []string{dev.RunID, verify.RunID, verify.RunID + "-base"}
	sort.Strings(want)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("after cancel: %v, want %v", got, want)
	}
}
