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
	if got := waiting(t, s, ids[1]); !strings.Contains(got, "槽位已满（1/1）") {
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

// T-33 C1–C4: queued tasks report why they wait (overlapping areas with conflicting task ID, full slots,
// no space with the bot's engine) and clear the reason once the task starts running.
func TestTaskWaitReasonsDetailAndClear(t *testing.T) {
	s, _, sp, _ := spaceSetup(t) // 1 slot, claude + script
	s.AssignSpace("demo", sp)
	if _, err := s.SetSlots(sp, 2); err != nil {
		t.Fatal(err)
	}

	// C1: overlapping areas show "改动范围重叠" and the conflicting task ID even when a slot is free.
	t1, err := s.CreateTask("demo", store.NewTask{Title: "edit pages", Bot: "demo-dev-1", Areas: []string{"web/src/pages/"}})
	if err != nil {
		t.Fatal(err)
	}
	t2, err := s.CreateTask("demo", store.NewTask{Title: "edit task page", Bot: "demo-dev-1", Areas: []string{"web/src/pages/task.tsx"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.MoveTask(t1.ID, 1); err != nil {
		t.Fatal(err)
	}
	run1, err := s.NextRun(sp)
	if err != nil || run1 == nil || run1.TaskID != t1.ID {
		t.Fatalf("start t1: %v %+v", err, run1)
	}
	if got := waiting(t, s, t2.ID); !strings.Contains(got, "改动范围重叠") || !strings.Contains(got, t1.ID) {
		t.Fatalf("C1 overlap waiting = %q, want 改动范围重叠 and %s", got, t1.ID)
	}
	// C4: t1 itself is now running so it must have no waiting reason.
	if got := waiting(t, s, t1.ID); got != "" {
		t.Fatalf("C4 running t1 still has waiting = %q", got)
	}

	// C2: disjoint areas fill the remaining slot, and a third task waits with "槽位已满".
	t3, err := s.CreateTask("demo", store.NewTask{Title: "store work", Bot: "demo-dev-1", Areas: []string{"internal/store/"}})
	if err != nil {
		t.Fatal(err)
	}
	t4, err := s.CreateTask("demo", store.NewTask{Title: "api work", Bot: "demo-dev-1", Areas: []string{"internal/api/"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.MoveTask(t3.ID, 1); err != nil {
		t.Fatal(err)
	}
	run3, err := s.NextRun(sp)
	if err != nil || run3 == nil || run3.TaskID != t3.ID {
		t.Fatalf("start t3: %v %+v", err, run3)
	}
	if got := waiting(t, s, t4.ID); !strings.Contains(got, "槽位已满") {
		t.Fatalf("C2 full slots waiting = %q, want 槽位已满", got)
	}

	// C3: a task assigned to an engine no online space has shows "没有空间能跑这个引擎".
	codexBot, err := s.AddBot("demo", "dev", "Codex-1", "codex")
	if err != nil {
		t.Fatal(err)
	}
	t5, err := s.CreateTask("demo", store.NewTask{Title: "codex task", Bot: codexBot.ID, Areas: []string{"cmd/"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, s, t5.ID); !strings.Contains(got, "没有空间能跑这个引擎") {
		t.Fatalf("C3 missing engine waiting = %q, want 没有空间能跑这个引擎", got)
	}

	// C4: once t1 finishes and t2 starts executing, t2's old overlap reason is cleared.
	if err := s.FinishRun(sp, run1.RunID, store.RunResult{Outcome: "succeeded", Summary: "done"}); err != nil {
		t.Fatal(err)
	}
	// Finish t1's queued verify run so t2 can take the slot.
	ver1, err := s.NextRun(sp)
	if err != nil || ver1 == nil || ver1.Kind != "verify" {
		t.Fatalf("verify t1: %v %+v", err, ver1)
	}
	if err := s.FinishRun(sp, ver1.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.MoveTask(t2.ID, 1); err != nil {
		t.Fatal(err)
	}
	run2, err := s.NextRun(sp)
	if err != nil || run2 == nil || run2.TaskID != t2.ID {
		t.Fatalf("start t2: %v %+v", err, run2)
	}
	if got := waiting(t, s, t2.ID); got != "" {
		t.Fatalf("C4 t2 started running but waiting = %q", got)
	}
}
