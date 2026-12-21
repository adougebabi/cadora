package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

func unclaimedLines(t *testing.T, s *store.Store, task string) []string {
	t.Helper()
	var out []string
	for _, m := range pmMessages(t, s, "pm:demo") {
		if txt := msgText(m); strings.Contains(txt, task) && strings.Contains(txt, "能开工") {
			out = append(out, txt)
		}
	}
	return out
}

// T-361 sat ready for 17 hours without a word. A dev run that could start but nobody takes is reported
// once after UnclaimedAfter, and not again on the next patrols.
func TestUnclaimedReadyRunIsReportedOnce(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, err := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, task.ID); got != "马上开始" {
		t.Fatalf("not ready: %q", got)
	}
	if err := s.WatchUnclaimed(); err != nil {
		t.Fatal(err)
	}
	c.add(10 * time.Minute)
	s.WatchUnclaimed()
	if got := unclaimedLines(t, s, task.ID); len(got) != 0 {
		t.Fatalf("reported before %s: %v", store.UnclaimedAfter, got)
	}
	c.add(6 * time.Minute)
	s.WatchUnclaimed()
	c.add(5 * time.Minute)
	s.WatchUnclaimed()
	got := unclaimedLines(t, s, task.ID)
	if len(got) != 1 || !strings.Contains(got[0], "还没有空间来领") {
		t.Fatalf("want one report, got %v", got)
	}
	d, err := s.DiagnoseDispatch("demo")
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Unclaimed) != 1 || d.Unclaimed[0].Task != task.ID || d.Unclaimed[0].ReadyMins < 15 {
		t.Fatalf("diagnosis unclaimed = %+v", d.Unclaimed)
	}
	if len(d.WaitHours) == 0 || !strings.Contains(strings.Join(d.WaitHours, ";"), "能开工但没有空间来领") {
		t.Fatalf("wait hours = %v", d.WaitHours)
	}

	// Once a space takes it, it is forgotten.
	if run, _ := s.NextRun(sp); run == nil || run.TaskID != task.ID {
		t.Fatalf("not dispatched: %+v", run)
	}
	s.WatchUnclaimed()
	if d, _ := s.DiagnoseDispatch("demo"); len(d.Unclaimed) != 0 {
		t.Fatalf("still unclaimed after dispatch: %+v", d.Unclaimed)
	}
}

// A run a space passes over says why, and the sampled waits sort it by kind.
func TestDispatchSkipReasonIsSampled(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SetSlots(sp, 2); err != nil {
		t.Fatal(err)
	}
	a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1", Areas: []string{"web/a.tsx"}})
	b, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1", Areas: []string{"web/a.tsx"}})
	if run, _ := s.NextRun(sp); run == nil || run.TaskID != a.ID {
		t.Fatalf("A not dispatched: %+v", run)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("B overlaps A but started: %+v", run)
	}
	for range 3 {
		if err := s.WatchUnclaimed(); err != nil {
			t.Fatal(err)
		}
		c.add(store.DispatchSampleEvery)
	}
	h, err := s.DispatchWaitHours("demo", 24)
	if err != nil {
		t.Fatal(err)
	}
	if h["改动范围重叠"] < 0.2 {
		t.Fatalf("B's overlap wait not sampled: %v (B is %s)", h, b.ID)
	}
}
