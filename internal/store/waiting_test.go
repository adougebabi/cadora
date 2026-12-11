package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

func waiting(t *testing.T, s *store.Store, id string) string {
	t.Helper()
	task, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	return task.Waiting
}

// T-27 C1/C2: a space with N free slots takes N ready tasks at once, and a slot change counts right away.
func TestSlotsFillAndChangeWithoutRestart(t *testing.T) {
	s, _, sp, _ := spaceSetup(t) // 1 slot
	s.AssignSpace("demo", sp)
	var ids []string
	for _, title := range []string{"A", "B", "C"} {
		task, err := s.CreateTask("demo", store.NewTask{Title: title, Bot: "demo-dev-1", Areas: []string{title + "/"}})
		if err != nil {
			t.Fatal(err)
		}
		ids = append([]string{task.ID}, ids...) // a new task goes in front of its priority
	}
	if run, _ := s.NextRun(sp); run == nil || run.TaskID != ids[0] {
		t.Fatalf("first: %+v", run)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("one slot, but a second run started: %+v", run)
	}
	if got := waiting(t, s, ids[1]); !strings.Contains(got, "槽位都在用（1/1）") {
		t.Fatalf("B waiting = %q", got)
	}
	if _, err := s.SetSlots(sp, 3); err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, ids[1]); got != "马上开始" {
		t.Fatalf("B after 3 slots = %q", got)
	}
	for _, want := range ids[1:] {
		if run, _ := s.NextRun(sp); run == nil || run.TaskID != want {
			t.Fatalf("want %s, got %+v", want, run)
		}
	}
	list, _ := s.Spaces()
	if len(list[0].Running) != 3 || list[0].Running[0].TaskID == "" || list[0].Running[0].LastActivity == 0 {
		t.Fatalf("slots shown = %+v", list[0].Running)
	}
}

// Every reason a queued task does not start is spelled out, instead of the task silently waiting.
func TestWaitReasons(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	if got := waiting(t, s, task.ID); !strings.Contains(got, "没有分配") {
		t.Fatalf("no space: %q", got)
	}
	s.AssignSpace("demo", sp)
	if got := waiting(t, s, task.ID); got != "马上开始" {
		t.Fatalf("ready: %q", got)
	}

	// The person has too much to look at: open flow decisions count, PM's own questions do not.
	s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":1}`))
	if _, err := s.AskDecision("demo", "", "只查询还是建任务？", nil2()); err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, task.ID); got != "马上开始" {
		t.Fatalf("a PM question held up the work: %q", got)
	}
	ver := devToVerify(t, s, sp, task.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}) // A awaits merge
	blocker, _ := s.CreateTask("demo", store.NewTask{Title: "C", Bot: "demo-dev-1"})
	if got := waiting(t, s, blocker.ID); !strings.Contains(got, "等你处理的事已有 1 件") || !strings.Contains(got, "上限 1") {
		t.Fatalf("wip cap: %q", got)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("started despite the cap: %+v", run)
	}
	s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":4}`))
	if got := waiting(t, s, blocker.ID); got != "马上开始" {
		t.Fatalf("cap raised: %q", got)
	}
}

func nil2() []model.Option { return []model.Option{{Label: "建任务"}, {Label: "只查询"}} }

// T-27 C3: a run that stops logging is flagged, and one far past its time limit gives its slot back.
func TestStalledAndOvertimeRuns(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	run, _ := s.NextRun(sp)
	keepAlive := func(d time.Duration) {
		for step := time.Minute; d > 0; d -= step {
			c.add(step)
			s.RunEvents(sp, run.RunID, nil) // the space keeps reporting, but no log lines
		}
	}
	keepAlive(store.RunStalledAfter + time.Minute)
	list, _ := s.Spaces()
	if len(list[0].Running) != 1 || !list[0].Running[0].Stalled {
		t.Fatalf("not flagged: %+v", list[0].Running)
	}
	s.Sweep()
	if list, _ = s.Spaces(); len(list[0].Running) != 1 {
		t.Fatal("a quiet run within its time limit was given up")
	}
	keepAlive(time.Duration(store.RunMinutesBySize["large"])*time.Minute + store.RunOvertimeGrace)
	s.Sweep()
	if list, _ = s.Spaces(); len(list[0].Running) != 0 || list[0].SlotsUsed != 0 {
		t.Fatalf("overtime run still holds the slot: %+v", list[0].Running)
	}
	if next, _ := s.NextRun(sp); next == nil || next.TaskID != task.ID || next.RunID == run.RunID {
		t.Fatalf("not requeued: %+v", next)
	}
	if cancel, _ := s.RunEvents(sp, run.RunID, nil); !cancel {
		t.Fatal("the space is not told to stop the old run")
	}
}
