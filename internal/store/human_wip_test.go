package store_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"cadora/internal/store"
)

// cadora: T-954 C1
// Guard: however much waits for the person, new dev and design tasks are still dispatched, and PM does not
// report the queue as stopped.
func TestPendingItemsDoNotHoldDispatch(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":10}`)); err != nil {
		t.Fatal(err)
	}
	// Each round starts a new dev task on top of the ones already waiting for his merge.
	for i := range 12 {
		task, err := s.CreateTask("demo", store.NewTask{Title: fmt.Sprintf("待合并 %d", i), Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		ver := devToVerify(t, s, sp, task.ID)
		if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
			t.Fatal(err)
		}
	}
	if st, err := s.Status("demo"); err != nil || st.WaitingOnPerson.Count != 12 {
		t.Fatalf("waiting on the person: %v %+v", err, st)
	}

	page, err := s.CreateTask("demo", store.NewTask{Title: "新页面", Bot: "demo-dev-1", Design: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Deps) != 1 {
		t.Fatalf("no design task: %+v", page)
	}
	if got := waiting(t, s, page.Deps[0]); got != "马上开始" {
		t.Fatalf("design task waits: %q", got)
	}
	if err := s.ReportQueueProgress(); err != nil {
		t.Fatal(err)
	}
	for _, chat := range []string{"pm:demo", "group:demo"} {
		for _, m := range pmMessages(t, s, chat) {
			if strings.Contains(msgText(m), "派工停了") || strings.Contains(msgText(m), "待处理上限") {
				t.Fatalf("PM reports a stop in %s: %q", chat, msgText(m))
			}
		}
	}
	if run, err := s.NextRun(sp); err != nil || run == nil || run.Kind != "design" || run.TaskID != page.Deps[0] {
		t.Fatalf("design run: %v %+v", err, run)
	}
}

// cadora: T-954 C3
// A humanWipCap left in an older project's settings is read and ignored, whatever its value, and does not get in
// the way of saving other settings.
func TestLegacyHumanWipCapIsIgnored(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	for _, legacy := range []string{"0", "1", "99"} {
		if _, err := s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":`+legacy+`}`)); err != nil {
			t.Fatalf("humanWipCap %s: %v", legacy, err)
		}
		if p, err := s.SaveSettings("demo", json.RawMessage(`{"reworkCap":5}`)); err != nil || p.Settings.ReworkCap != 5 {
			t.Fatalf("saving another setting over humanWipCap %s: %v", legacy, err)
		}
		task, err := s.CreateTask("demo", store.NewTask{Title: "任务 " + legacy, Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		ver := devToVerify(t, s, sp, task.ID)
		if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
			t.Fatal(err)
		}
	}
}
