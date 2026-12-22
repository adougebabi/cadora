package store_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

func stallReports(t *testing.T, s *store.Store) []store.Report {
	t.Helper()
	done := make(chan []store.Report, 1)
	go func() { reps, _ := s.PendingReports(); done <- reps }()
	select {
	case reps := <-done:
		var out []store.Report
		for _, r := range reps {
			if strings.HasPrefix(r.Key, "stall:") {
				out = append(out, r)
			}
		}
		return out
	case <-time.After(5 * time.Second):
		t.Fatal("PendingReports hangs")
	}
	return nil
}

// A task he keeps retrying that keeps failing (each time for another reason) goes to PM once, and again
// only after StallFails more failures.
func TestTaskThatKeepsFailingGoesToPM(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	if err := s.SetTaskOrigin("demo", []string{task.ID}, "pm:demo", "m1"); err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		failDev(t, s, c, sp, fmt.Sprintf("第 %c 种失败", 'a'+i))
	}
	if reps := stallReports(t, s); len(reps) != 0 {
		t.Fatalf("stuck after 3: %+v", reps)
	}
	ds, _ := s.Decisions("open")
	if len(ds) != 1 {
		t.Fatalf("no rework card: %+v", ds)
	}
	if _, err := s.Decide(ds[0].ID, "continue"); err != nil {
		t.Fatal(err)
	}
	failDev(t, s, c, sp, "第 d 种失败")
	reps := stallReports(t, s)
	if len(reps) != 1 || !strings.HasPrefix(reps[0].Key, "stall:fails:1:4:") || reps[0].Conversation != "pm:demo" {
		t.Fatalf("reports = %+v", reps)
	}
	if st, ok := store.ParseStallKey(reps[0].Key); !ok || st.Kind != "fails" || st.Fails != 4 {
		t.Fatalf("key = %q -> %+v", reps[0].Key, st)
	}
	before, _ := s.Task(task.ID)
	if err := s.MarkReported(task.ID, reps[0].Key); err != nil {
		t.Fatal(err)
	}
	c.add(time.Hour)
	if reps := stallReports(t, s); len(reps) != 0 {
		t.Fatalf("reported twice: %+v", reps)
	}
	// The outcome reports keep their own record: marking the stall does not make them report again.
	if after, _ := s.Task(task.ID); after.State != before.State {
		t.Fatalf("state moved: %s -> %s", before.State, after.State)
	}
}

func TestNoStallReportsWithoutPM(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1"})
	s.TaskActionWithReason(task.ID, "pause", "pm", "")
	c.add(48 * time.Hour)
	if reps := stallReports(t, s); len(reps) != 0 {
		t.Fatalf("reports = %+v", reps)
	}
}

// A paused task is his choice, never stuck.
func TestPausedTaskIsNotStuck(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1"})
	if _, err := s.TaskActionWithReason(task.ID, "pause", "pm", ""); err != nil {
		t.Fatal(err)
	}
	c.add(48 * time.Hour)
	if reps := stallReports(t, s); len(reps) != 0 {
		t.Fatalf("reports = %+v", reps)
	}
}

// A card waiting for him a day goes to PM: can he act on it at all?
func TestWaitingForHimADayGoesToPM(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	for i := range 3 {
		failDev(t, s, c, sp, fmt.Sprintf("第 %c 种失败", 'a'+i))
	}
	if reps := stallReports(t, s); len(reps) != 0 {
		t.Fatalf("too early: %+v", reps)
	}
	c.add(store.StallWaiting)
	if reps := stallReports(t, s); len(reps) != 1 || !strings.HasPrefix(reps[0].Key, "stall:waiting:") {
		t.Fatalf("reports = %+v", reps)
	}
}
