package store_test

import (
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func TestCriteriaUpdateQueuesFreshVerification(t *testing.T) {
	s, _, space, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", space); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{
		Title: "change verified check before merge", Bot: "demo-dev-1",
		Criteria: []model.Criterion{{Text: "健康检查"}},
		Checks:   []model.Check{{ID: "c1", HTTP: &model.HTTPCheck{URL: "/old-health"}, Criteria: []string{"C1"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	failed := devToVerify(t, s, space, task.ID)
	if err := s.FinishRun(space, failed.RunID, store.RunResult{
		Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "c1", Status: "fail", Criteria: []string{"C1"}}},
	}); err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, space, task.ID)
	oldResult := store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "c1", Status: "pass", Criteria: []string{"C1"}}}}
	if err := s.FinishRun(space, ver.RunID, oldResult); err != nil {
		t.Fatal(err)
	}
	update := store.TaskCriteriaUpdate{
		FailedCheckID: "c1", Reason: "修正健康检查地址",
		Criteria: []model.Criterion{{ID: "C1", Text: "新健康检查"}},
		Checks:   []model.Check{{ID: "c1", HTTP: &model.HTTPCheck{URL: "/health"}}},
	}
	if err := s.UpdateTaskCriteria("demo", task.ID, update); err != nil {
		t.Fatal(err)
	}
	detail, err := s.Task(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.State != "verifying" || detail.Criteria[0].Proof != "" || detail.AcceptanceResult != nil {
		t.Fatalf("old acceptance remained after editing criteria: %+v", detail)
	}
	if len(detail.CriteriaChanges) != 1 || detail.CriteriaChanges[0].FailedRunID != failed.RunID {
		t.Fatalf("missing link to failed run %s: %+v", failed.RunID, detail.CriteriaChanges)
	}
	if result, err := s.LatestVerification(task.ID); err != nil || result != nil {
		t.Fatalf("old run still displayed as verifying the new criteria: %+v, %v", result, err)
	}
	next, err := s.NextRun(space)
	if err != nil || next == nil || next.Kind != "verify" || len(next.Checks) != 1 || next.Checks[0].HTTP.URL != "/health" {
		t.Fatalf("fresh verification did not receive the corrected check: %+v, %v", next, err)
	}
	if err := s.FinishRun(space, next.RunID, oldResult); err != nil {
		t.Fatal(err)
	}
	if result, err := s.LatestVerification(task.ID); err != nil || result == nil || result.RunID != next.RunID {
		t.Fatalf("fresh verification not shown: %+v, %v", result, err)
	}
}
