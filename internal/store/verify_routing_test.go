package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// A verification whose before preview cannot be prepared goes to PM with the original setup error.
func TestVerifyEnvFailureGoesToPM(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "看板", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开看板时，应显示 todo 泳道"}}})
	ver := devToVerify(t, s, sp, task.ID)
	const baselineError = "ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK\nRead-only file system (os error 30)"
	checks := []flow.CheckResult{
		{ID: "before-preview", Status: "error", Cause: flow.CauseEnv, Summary: "环境问题，改动前预览准备失败", Output: baselineError},
		{ID: "ai-C1", Status: "fail", Summary: "看不到泳道", Criteria: []string{"C1"}, AI: true},
	}
	issue := "环境问题，改动前预览准备失败：\n" + baselineError
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: checks, ScreenshotIssue: issue}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !s.InTriage(task.ID) || got.ReworkCount != 0 {
		t.Fatalf("env failure: state=%s triage=%v rework=%d", got.State, s.InTriage(task.ID), got.ReworkCount)
	}
	if !strings.Contains(got.ParkedReason, "验收环境有问题") {
		t.Fatalf("parked reason: %q", got.ParkedReason)
	}
	if run, _ := s.NextRun(sp); run != nil {
		t.Fatalf("nothing should run before PM decides: %+v", run)
	}
	v, err := s.LatestVerification(task.ID)
	if err != nil || v == nil || v.ScreenshotIssue != issue || v.Checks[0].Output != baselineError ||
		v.AcceptanceResult == nil || v.AcceptanceResult.ReworkCount != 0 {
		t.Fatalf("verification result: %+v, err=%v", v, err)
	}
}

// Missing mock scenarios are the dev bot's to build: the round goes back to development.
func TestVerifyMockFailureGoesToDev(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.PMTriagesStops = true
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "看板", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开看板时，应显示 todo 泳道"}}})
	ver := devToVerify(t, s, sp, task.ID)
	checks := []flow.CheckResult{{ID: "ai-C1", Status: "fail", Cause: flow.CauseMock, Summary: "mock 里没有 todo 泳道的任务卡", Criteria: []string{"C1"}, AI: true}}
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: checks}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(task.ID); got.State != "ready" || got.ReworkCount != 1 {
		t.Fatalf("mock failure: state=%s rework=%d", got.State, got.ReworkCount)
	}
	if run, _ := s.NextRun(sp); run == nil || run.Kind != "dev" {
		t.Fatalf("next run: %+v", run)
	}
}

// Uncovered cases do not hold the task back; PM is told once.
func TestVerifyGapsReportToPM(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "列表", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开列表时，应等高"}}})
	ver := devToVerify(t, s, sp, task.ID)
	checks := []flow.CheckResult{
		{ID: "ai-C1", Status: "pass", Summary: "等高", Criteria: []string{"C1"}, AI: true},
		{ID: "ai-gap-1", Status: flow.StatusGap, Summary: "只测了单行，没测多行列表", AI: true},
	}
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: checks}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(task.ID); got.State == "parked" || got.State == "ready" {
		t.Fatalf("a gap held the task back: %s", got.State)
	}
	if gaps, _ := s.TaskGaps(task.ID); len(gaps) != 1 || gaps[0] != "只测了单行，没测多行列表" {
		t.Fatalf("gaps: %v", gaps)
	}
	key := ""
	reports, _ := s.PendingReports()
	for _, r := range reports {
		if r.TaskID == task.ID && strings.HasPrefix(r.Key, "gaps:") {
			key = r.Key
		}
	}
	if key != "gaps:"+ver.RunID {
		t.Fatalf("no gap report for PM: %+v", reports)
	}
	s.MarkReported(task.ID, key)
	s.FinishGaps(task.ID)
	reports, _ = s.PendingReports()
	for _, r := range reports {
		if strings.HasPrefix(r.Key, "gaps:") {
			t.Fatalf("gap reported twice: %+v", r)
		}
	}
}
