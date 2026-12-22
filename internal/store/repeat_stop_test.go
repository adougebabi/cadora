package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

// failDev hands the task's queued dev run to the space and fails it with summary.
func failDev(t *testing.T, s *store.Store, c *clock, sp, summary string) {
	t.Helper()
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Kind != "dev" {
		t.Fatalf("no dev run: %+v %v", run, err)
	}
	c.add(store.QuickFailure + time.Minute) // a run that worked a while: not the engine's quick failure
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: summary}); err != nil {
		t.Fatal(err)
	}
}

func hasFlag(t *model.Task, flag string) bool {
	for _, f := range t.Flags {
		if f == flag {
			return true
		}
	}
	return false
}

// The same failure twice: no third run, PM gets it (8b). Without PM the old retries stay.
func TestSameFailureTwiceGoesToPM(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	failDev(t, s, c, sp, "构建在 R-1 里失败：找不到模块 ./export（12 秒）")
	if got, _ := s.Task(task.ID); got.State != "ready" {
		t.Fatalf("first failure not retried: %s", got.State)
	}
	failDev(t, s, c, sp, "构建在 R-2 里失败：找不到模块 ./export（9 秒）")
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !s.InTriage(task.ID) || !hasFlag(got, "triage_kind:repeat_failure") {
		t.Fatalf("not stopped for PM: %s %v", got.State, got.Flags)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("retried anyway: %+v", run)
	}
	// PM did nothing: he gets the card, worded for a repeated failure.
	if err := s.FinishTriage(task.ID); err != nil {
		t.Fatal(err)
	}
	ds, _ := s.Decisions("open")
	if len(ds) != 1 || ds[0].Kind != "repeat_failure" {
		t.Fatalf("decisions = %+v", ds)
	}
}

func TestDifferentFailuresKeepRetrying(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	failDev(t, s, c, sp, "构建失败：找不到模块 ./export")
	failDev(t, s, c, sp, "单测失败：导出的表头少了一列")
	if got, _ := s.Task(task.ID); got.State != "ready" || s.InTriage(task.ID) {
		t.Fatalf("stopped on different failures: %s", got.State)
	}
}

// A run the engine refused a tool to stops at once (8a): the next run would be refused too.
func TestRefusedToolStopsAtOnce(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	failDev(t, s, c, sp, "没能运行测试\n被权限拦下的工具：Bash(pnpm test)")
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !hasFlag(got, "triage_kind:tool_blocked") || !strings.Contains(got.ParkedReason, "pnpm test") {
		t.Fatalf("not stopped: %s %q %v", got.State, got.ParkedReason, got.Flags)
	}
}

func TestTaskOutputAndUserSaid(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	if out := s.TaskOutput(task.ID); len(out) != 0 {
		t.Fatalf("new task has output: %v", out)
	}
	if _, err := s.PostMessage("pm:demo", "user", "text", map[string]any{"text": "导出那个先不做了，取消吧"}); err != nil {
		t.Fatal(err)
	}
	if !s.UserSaid("demo", "先不做了，取消吧") || s.UserSaid("demo", "重新设计") || s.UserSaid("demo", "") {
		t.Fatal("UserSaid wrong")
	}
}
