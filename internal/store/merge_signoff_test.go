package store_test

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// verified runs a task to a verification that proves its only criterion.
func verified(t *testing.T, s *store.Store, sp string) *model.Task {
	t.Helper()
	task, err := s.CreateTask("demo", store.NewTask{Title: "设置页按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应有保存按钮"}}})
	if err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded",
		Checks: []flow.CheckResult{{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}}}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	return got
}

func pmChatHas(t *testing.T, s *store.Store, substr string) bool {
	t.Helper()
	msgs, _ := s.Messages("pm:demo")
	for _, m := range msgs {
		raw, _ := json.Marshal(m.Body)
		if strings.Contains(string(raw), substr) {
			return true
		}
	}
	return false
}

// A verified task waits for PM's signature, not for him; PM signs, it merges, and he is told who signed
// and how to roll it back.
func TestPMSignsVerifiedMerge(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task := verified(t, s, sp)
	if task.State != "awaiting_merge" || !s.InMergeReview(task.ID) {
		t.Fatalf("not held for PM: %s", task.State)
	}
	if pmChatHas(t, s, "等你合并") {
		t.Fatal("the merge card reached him before PM signed")
	}
	for _, it := range mustInbox(t, s) {
		if it.TaskID == task.ID {
			t.Fatalf("in his inbox: %+v", it)
		}
	}
	reps, _ := s.PendingReports()
	found := false
	for _, r := range reps {
		found = found || (r.TaskID == task.ID && strings.HasPrefix(r.Key, "merge_review:"))
	}
	if !found {
		t.Fatalf("not reported to PM: %+v", reps)
	}
	if err := s.SignMerge(task.ID, "截图里保存按钮在，样式对"); err != nil {
		t.Fatal(err)
	}
	in, _ := s.NextRun(sp)
	if in == nil || in.Kind != "integrate" {
		t.Fatalf("not merging: %+v", in)
	}
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "def5678abc"}); err != nil {
		t.Fatal(err)
	}
	if !pmChatHas(t, s, "回滚 "+task.ID) {
		t.Fatal("he was not told PM signed and how to roll back")
	}
	rt, err := s.RevertMerged(task.ID, "按钮位置不对")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rt.Brief, "git revert def5678abc") || rt.Priority != "high" {
		t.Fatalf("revert task = %+v", rt)
	}
}

// PM does not sign: the merge card goes to him as before. A project that wants to merge itself skips PM.
func TestUnsignedMergeGoesToHim(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task := verified(t, s, sp)
	if err := s.FinishMergeReview(task.ID); err != nil {
		t.Fatal(err)
	}
	if s.InMergeReview(task.ID) || !pmChatHas(t, s, "等你合并") {
		t.Fatal("unsigned merge not handed to him")
	}

	if _, err := s.SaveSettings("demo", json.RawMessage(`{"mergeApprover":"me"}`)); err != nil {
		t.Fatal(err)
	}
	other := verified(t, s, sp)
	if s.InMergeReview(other.ID) {
		t.Fatal("mergeApprover=me still waits for PM")
	}
}
