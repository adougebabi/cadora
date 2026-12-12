package store_test

import (
	"reflect"
	"sort"
	"testing"
	"time"

	"cadora/internal/store"
)

func TestStaleWork(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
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
	got, err := s.PendingCleanup(sp, names, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Fatalf("while going: %v", got)
	}
	if _, err := s.TaskAction(task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	c.add(72 * time.Hour)
	items, err := s.PendingCleanup(sp, names, nil)
	if err != nil {
		t.Fatal(err)
	}
	var paths []string
	for _, item := range items {
		paths = append(paths, item.Path)
	}
	sort.Strings(paths)
	want := []string{dev.RunID, verify.RunID, verify.RunID + "-base"}
	sort.Strings(want)
	if !reflect.DeepEqual(paths, want) {
		t.Fatalf("after cancel: %v, want %v", paths, want)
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
	stale := func() []store.CleanupItem {
		t.Helper()
		got, err := s.PendingCleanup(sp, names, nil)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	// The rework is queued: nothing has taken the directory over yet.
	if got := stale(); len(got) != 0 {
		t.Fatalf("rework queued: %v", got)
	}
	second, _ := s.NextRun(sp)
	if second == nil || second.Kind != "dev" {
		t.Fatalf("rework = %+v", second)
	}
	if got := stale(); len(got) != 0 {
		t.Fatalf("preparing rework: %v", got)
	}
	if err := s.FinishRun(sp, second.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Commits: 1, HeadSHA: "abc"}); err != nil {
		t.Fatal(err)
	}
	if v, _ := s.NextRun(sp); v == nil || v.Kind != "verify" {
		t.Fatalf("verify = %+v", v)
	}
	if got := stale(); len(got) != 0 {
		t.Fatalf("verifying: %v", got)
	}
}
