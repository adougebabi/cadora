package store_test

import (
	"reflect"
	"sort"
	"testing"

	"cadora/internal/store"
)

// TestStaleWork: a task still going keeps its latest run's worktree and its latest dev run's working
// directory (a rework reuses it); a canceled task keeps none; directories of runs the control plane does
// not know are left to the space's age limit.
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
	got, err := s.StaleWork(names, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Fatalf("while going: %v", got)
	}
	if _, err := s.TaskAction(task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	got, _ = s.StaleWork(names, nil)
	sort.Strings(got)
	want := []string{dev.RunID, verify.RunID, verify.RunID + "-base"}
	sort.Strings(want)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("after cancel: %v, want %v", got, want)
	}
}

// TestStaleWorkReused: across a rework the previous dev run's directory stays while the rework is queued and
// while the next dev run prepares, and stays afterwards if that run reuses it.
func TestStaleWorkReused(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.CreateTask("demo", store.NewTask{Title: "Fix", Brief: "", Bot: "demo-dev-1"})
	first, _ := s.NextRun(sp)
	if err := s.FinishRun(sp, first.RunID, store.RunResult{Outcome: "failed", Summary: "没做完"}); err != nil {
		t.Fatal(err)
	}
	names := []string{first.RunID}
	stale := func(reuse map[string]string) []string {
		t.Helper()
		got, err := s.StaleWork(names, reuse)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	// The rework is queued: nothing has taken the directory over yet.
	if got := stale(nil); len(got) != 0 {
		t.Fatalf("rework queued: %v", got)
	}
	second, _ := s.NextRun(sp)
	if second == nil || second.Kind != "dev" {
		t.Fatalf("rework = %+v", second)
	}
	// The controller can assign a run just before the node reports that it has reused the directory.
	if got := stale(map[string]string{first.RunID: second.RunID}); len(got) != 0 {
		t.Fatalf("reused while running: %v", got)
	}
	if got := stale(nil); len(got) != 0 {
		t.Fatalf("preparing rework: %v", got)
	}
	if err := s.FinishRun(sp, second.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Commits: 1, HeadSHA: "abc"}); err != nil {
		t.Fatal(err)
	}
	if v, _ := s.NextRun(sp); v == nil || v.Kind != "verify" {
		t.Fatalf("verify = %+v", v)
	}
	if got := stale(nil); !reflect.DeepEqual(got, []string{first.RunID}) {
		t.Fatalf("finished rework without reuse: %v", got)
	}
	// Verifying: the reused directory is the latest dev run's, so it stays; a "-base" name never borrows.
	if got := stale(map[string]string{first.RunID: second.RunID, "R-x-base": second.RunID}); len(got) != 0 {
		t.Fatalf("reused while verifying: %v", got)
	}
}
