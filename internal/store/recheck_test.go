package store_test

import (
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func criterionIDs(cs []model.Criterion) []string {
	var out []string
	for _, c := range cs {
		out = append(out, c.ID)
	}
	return out
}

// After a failed verification the dev bot fixes C2; the next verification judges only C2 and keeps C1's pass.
// When the person sends it back, he disputes a pass: everything is judged again.
func TestRecheckOnlyWhatFailed(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "列表", Bot: "demo-dev-1", Criteria: []model.Criterion{
		{Text: "当打开列表时，应显示标题"}, {Text: "当列表多行时，应等高"}}})
	ver := devToVerify(t, s, sp, task.ID)
	if got := criterionIDs(ver.Criteria); len(got) != 2 {
		t.Fatalf("first round judges every criterion: %v", got)
	}
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "ai-C1", Status: "pass", Summary: "有标题", Criteria: []string{"C1"}, AI: true},
		{ID: "ai-C2", Status: "fail", Summary: "第二行矮了", Criteria: []string{"C2"}, AI: true},
	}})
	ver = devToVerify(t, s, sp, task.ID)
	if got := criterionIDs(ver.Criteria); len(got) != 1 || got[0] != "C2" {
		t.Fatalf("recheck judges only the failed criterion: %v", got)
	}
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "ai-C2", Status: "pass", Summary: "等高了", Criteria: []string{"C2"}, AI: true},
	}})
	got, _ := s.Task(task.ID)
	if got.State != "awaiting_merge" || got.Criteria[0].Status != "pass" || got.Criteria[1].Status != "pass" {
		t.Fatalf("after recheck: %s %+v", got.State, got.Criteria)
	}

	// PM hands back a task whose verification passed: it disputes a pass too, so no carry-over.
	if _, err := s.HandBackToDev(task.ID, "空列表时标题不该显示"); err != nil {
		t.Fatal(err)
	}
	ver = devToVerify(t, s, sp, task.ID)
	if got := criterionIDs(ver.Criteria); len(got) != 2 {
		t.Fatalf("after PM disputes a passed verification every criterion is judged again: %v", got)
	}
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "ai-C1", Status: "pass", Summary: "有标题", Criteria: []string{"C1"}, AI: true},
		{ID: "ai-C2", Status: "pass", Summary: "等高", Criteria: []string{"C2"}, AI: true},
	}})

	// He sends it back: no carry-over.
	if _, err := s.TaskActionAs(task.ID, "back", "标题颜色不对"); err != nil {
		t.Fatal(err)
	}
	ver = devToVerify(t, s, sp, task.ID)
	if got := criterionIDs(ver.Criteria); len(got) != 2 {
		t.Fatalf("after his send-back every criterion is judged again: %v", got)
	}
}
