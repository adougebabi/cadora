package store_test

import (
	"strings"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// failTwice runs a task through two verifications that fail the same criterion (verify-bot judged, no
// machine check), which hands it to PM's triage.
func failTwice(t *testing.T, s *store.Store, sp, taskID string) {
	t.Helper()
	failing := []flow.CheckResult{{ID: "ai-C1", Status: "fail", Summary: "按钮宽 118px，不是 120px", Criteria: []string{"C1"}, AI: true}}
	for round := 1; round <= 2; round++ {
		ver := devToVerify(t, s, sp, taskID)
		if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: failing}); err != nil {
			t.Fatal(err)
		}
	}
	if got, _ := s.Task(taskID); got.State != "parked" || !s.InTriage(taskID) {
		t.Fatalf("not in triage: %+v", got)
	}
}

// PM fixes a criterion that could never pass: the same work is verified again, no new dev round, and he is
// never asked.
func TestTriageFixedCriterionIsVerifiedAgain(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应保存按钮宽 120px"}}})
	failTwice(t, s, sp, task.ID)
	if err := s.UpdateTaskCriteria("demo", task.ID, store.TaskCriteriaUpdate{FailedCheckID: "ai-C1", Reason: "写死的宽度随字体变化，改成约束",
		Criteria: []model.Criterion{{ID: "C1", Text: "当打开设置页时，应保存按钮宽度 ≥ 100px 且文字不换行"}}}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "verifying" || s.InTriage(task.ID) {
		t.Fatalf("after the fix: %s triage=%v", got.State, s.InTriage(task.ID))
	}
	if run, _ := s.NextRun(sp); run == nil || run.Kind != "verify" {
		t.Fatalf("not verified again: %+v", run)
	}
	s.FinishTriage(task.ID)
	if ds, _ := s.Decisions("open"); len(ds) != 0 {
		t.Fatalf("he was asked: %+v", ds)
	}
}

// PM never answers: after TriageStale he gets the decision card.
func TestStaleTriageGoesToHim(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应有保存按钮"}}})
	failTwice(t, s, sp, task.ID)
	s.FinishStaleTriages()
	if ds, _ := s.Decisions("open"); len(ds) != 0 {
		t.Fatalf("asked before PM had time: %+v", ds)
	}
	c.add(store.TriageStale + time.Minute)
	if err := s.FinishStaleTriages(); err != nil {
		t.Fatal(err)
	}
	ds, _ := s.Decisions("open")
	if len(ds) != 1 || ds[0].Kind != "rework_cap" || s.InTriage(task.ID) {
		t.Fatalf("decisions = %+v, triage=%v", ds, s.InTriage(task.ID))
	}
	// Retried by him: the next failure of the same criterion is not triaged again at this count.
	if _, err := s.Decide(ds[0].ID, "continue"); err != nil {
		t.Fatal(err)
	}
}

// The store has one database connection: reading the pending reports must not query again while it reads
// its rows. A task in triage that came from his message used to hang the PM patrol (and the server) here.
func TestPendingReportsWithTriagedTaskDoesNotHang(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应有保存按钮"}}})
	if err := s.SetTaskOrigin("demo", []string{task.ID}, "pm:demo", "m1"); err != nil {
		t.Fatal(err)
	}
	failTwice(t, s, sp, task.ID)
	done := make(chan []store.Report, 1)
	go func() { reps, _ := s.PendingReports(); done <- reps }()
	select {
	case reps := <-done:
		for _, r := range reps {
			if r.TaskID == task.ID && r.Key == "parked" {
				t.Fatalf("a task in triage was reported as stopped: %+v", reps)
			}
		}
	case <-time.After(10 * time.Second):
		t.Fatal("PendingReports hung on a task in triage")
	}
}

// The dev bot disputes a criterion it could not meet: the first failure of that criterion goes to PM's
// triage at once, with the dispute, instead of another dev round.
func TestDisputedCriterionGoesToPM(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应保存按钮宽 120px"}}})
	dev, _ := s.NextRun(sp)
	if dev == nil || !strings.Contains(dev.Brief, store.DisputeMark) {
		t.Fatalf("the brief does not say how to dispute a criterion: %+v", dev)
	}
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234",
		Summary: "按钮做好了。\n标准异议 C1：中文字体下 120px 放不下「保存草稿」四个字"})
	ver, _ := s.NextRun(sp)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded",
		Checks: []flow.CheckResult{{ID: "ai-C1", Status: "fail", Summary: "按钮宽 132px", Criteria: []string{"C1"}, AI: true}}})
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !s.InTriage(task.ID) || !strings.Contains(got.LastReport, "放不下") {
		t.Fatalf("dispute not triaged: %s %q", got.State, got.LastReport)
	}
}

// A dispute of a check by its own id, written in lower case (c4, not C4): it counts too.
func TestDisputedCheckGoesToPM(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "槽位", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开空间页时，应显示槽位"}}})
	dev, _ := s.NextRun(sp)
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234",
		Summary: "做好了。\n标准异议 e2e-regression：t697 脚本断言的是旧布局，不是这次改坏的"})
	ver, _ := s.NextRun(sp)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded",
		Checks: []flow.CheckResult{{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true},
			{ID: "e2e-regression", Status: "fail", Summary: "t697 没过"}}})
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !s.InTriage(task.ID) || !strings.Contains(got.LastReport, "旧布局") {
		t.Fatalf("dispute of a check not triaged: %s %q", got.State, got.LastReport)
	}
	if why := store.DisputedChecks("标准异议 c4：脚本过时", []flow.CheckResult{{ID: "c4", Criteria: []string{"C2"}}}); !strings.Contains(why, "脚本过时") {
		t.Fatalf("lower-case check id: %q", why)
	}
	if why := store.DisputedChecks("标准异议 c2：太窄", []flow.CheckResult{{ID: "c4", Criteria: []string{"C2"}}}); why == "" {
		t.Fatal("a dispute of the criterion a failed check covers")
	}
	if why := store.DisputedChecks("标准异议 C3：别的", []flow.CheckResult{{ID: "c4", Criteria: []string{"C2"}}}); why != "" {
		t.Fatalf("a dispute of something that did not fail: %q", why)
	}
}

// The self-check still failed on checks the dev bot disputes: PM triages before any verification runs.
func TestSelfCheckDisputeSkipsVerification(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "槽位", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开空间页时，应显示槽位"}}})
	dev, _ := s.NextRun(sp)
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234",
		Summary: "做好了。\n标准异议 c1：断言的是旧文案", SelfCheckDispute: "- c1（标准 C1）：没过\n开发 bot 的异议：\nc1：断言的是旧文案"})
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !s.InTriage(task.ID) || !strings.Contains(got.LastReport, "旧文案") {
		t.Fatalf("self-check dispute not triaged: %s %q", got.State, got.LastReport)
	}
	if next, _ := s.NextRun(sp); next != nil {
		t.Fatalf("a run was queued instead of waiting for PM: %+v", next)
	}
	// PM fixes the check: the same work is verified.
	if err := s.UpdateTaskCriteria("demo", task.ID, store.TaskCriteriaUpdate{Criteria: []model.Criterion{{ID: "C1", Text: "当打开空间页时，应显示槽位数"}}, Reason: "旧文案", FailedCheckID: "ai-C1"}); err != nil {
		t.Fatal(err)
	}
	if next, _ := s.NextRun(sp); next == nil || next.Kind != "verify" {
		t.Fatalf("after PM's fix: %+v", next)
	}
}
