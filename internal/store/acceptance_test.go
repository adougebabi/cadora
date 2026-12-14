package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// lastResultCard is the newest result card in the project group, with its structured copy decoded.
func lastResultCard(t *testing.T, s *store.Store) (model.Message, *model.AcceptanceResult) {
	t.Helper()
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Kind != "result" {
			continue
		}
		raw, ok := msgs[i].Body["acceptanceResult"]
		if !ok {
			return msgs[i], nil
		}
		b, _ := json.Marshal(raw)
		var a model.AcceptanceResult
		if err := json.Unmarshal(b, &a); err != nil {
			t.Fatal(err)
		}
		return msgs[i], &a
	}
	t.Fatal("no result card")
	return model.Message{}, nil
}

func lastGroupText(t *testing.T, s *store.Store, contains string) string {
	t.Helper()
	msgs, _ := s.Messages("group:demo")
	for i := len(msgs) - 1; i >= 0; i-- {
		if text, _ := msgs[i].Body["text"].(string); strings.Contains(text, contains) {
			return text
		}
	}
	t.Fatalf("no group line containing %q", contains)
	return ""
}

// C4: while the verification runs, the task reports which check it is on and how long it has run.
// C1 + C2: a failed verification lists every check (number, description, passed, reason only when it
// failed), which rework round it is and which dev bot it went back to; the group line says the same.
func TestAcceptanceFailedIsStructured(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应显示问候"}, {Text: "当接口返回时，应带 ok"}}})
	ver := devToVerify(t, s, sp, task.ID)

	running, err := s.AcceptanceResult(task.ID)
	if err != nil || running.State != "running" || running.RunID != ver.RunID {
		t.Fatalf("started: %v %+v", err, running)
	}
	c.add(42 * time.Second)
	if _, err := s.RunEvents(sp, ver.RunID, []store.RunEvent{{Kind: "progress", Current: 2, Total: 3}}); err != nil {
		t.Fatal(err)
	}
	running, _ = s.AcceptanceResult(task.ID)
	if running.Current != 2 || running.Total != 3 || running.ElapsedSec != 42 {
		t.Fatalf("progress: %+v", running)
	}
	if got, _ := s.Task(task.ID); got.AcceptanceResult == nil || got.AcceptanceResult.Current != 2 {
		t.Fatalf("task detail carries progress: %+v", got.AcceptanceResult)
	}

	c.add(18 * time.Second)
	checks := []flow.CheckResult{
		{ID: "greet", Status: "pass", Criteria: []string{"C1"}},
		{ID: "api", Status: "fail", Summary: "缺少 ok 字段", Output: "body: {}", Criteria: []string{"C2"}},
		{ID: "unit", Status: "error", Output: "line 1\npanic: boom"},
	}
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: checks}); err != nil {
		t.Fatal(err)
	}
	a, _ := s.AcceptanceResult(task.ID)
	if a.State != "failed" || a.ElapsedSec != 60 || len(a.Items) != 3 || a.Total != 3 {
		t.Fatalf("result: %+v", a)
	}
	want := []model.AcceptanceItem{
		{No: 1, ID: "greet", Description: "C1：当打开首页时，应显示问候", Passed: true, Status: "pass", Reason: ""},
		{No: 2, ID: "api", Description: "C2：当接口返回时，应带 ok", Passed: false, Status: "fail", Reason: "缺少 ok 字段"},
		{No: 3, ID: "unit", Description: "检查 unit", Passed: false, Status: "error", Reason: "panic: boom"},
	}
	for i, w := range want {
		g := a.Items[i]
		if g.No != w.No || g.ID != w.ID || g.Description != w.Description || g.Passed != w.Passed || g.Status != w.Status || g.Reason != w.Reason {
			t.Fatalf("item %d = %+v, want %+v", i+1, g, w)
		}
	}
	if a.ReworkCount != 1 || a.BotID != "demo-dev-1" || a.BotName == "" || a.Escalated {
		t.Fatalf("rework: %+v", a)
	}
	if a.Summary == "" {
		t.Fatal("the old summary line stays as the fallback")
	}
	_, card := lastResultCard(t, s)
	if card == nil || card.ReworkCount != 1 || len(card.Items) != 3 || card.BotID != "demo-dev-1" {
		t.Fatalf("card copy: %+v", card)
	}
	line := lastGroupText(t, s, "退回给你")
	if !strings.Contains(line, "2/3 项未通过") || !strings.Contains(line, "第 1 次打回") || !strings.Contains(line, "@"+a.BotName) {
		t.Fatalf("hand-back line: %q", line)
	}
	// The JSON the API sends: a passed item has an empty reason, not a missing one.
	b, _ := json.Marshal(a.Items[0])
	if !strings.Contains(string(b), `"reason":""`) || !strings.Contains(string(b), `"passed":true`) {
		t.Fatalf("item json: %s", b)
	}
}

// C3: a verification that passes and merges by itself ends up with the merge commit on the target branch,
// on the task and on the result card.
func TestAcceptancePassedAutoMergeHasMergeSHA(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"autoMerge":true}`)); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应显示问候"}}})
	ver := devToVerify(t, s, sp, task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "greet", Status: "pass", Criteria: []string{"C1"}}}}); err != nil {
		t.Fatal(err)
	}
	a, _ := s.AcceptanceResult(task.ID)
	if a.State != "passed" || a.MergeSHA != "" || a.ReworkCount != 0 || len(a.Items) != 1 || !a.Items[0].Passed {
		t.Fatalf("passed: %+v", a)
	}
	if line := lastGroupText(t, s, "验收通过"); !strings.Contains(line, "1 项全部通过") {
		t.Fatalf("pass line: %q", line)
	}
	in, _ := s.NextRun(sp)
	if in == nil || in.Kind != "integrate" {
		t.Fatalf("integrate: %+v", in)
	}
	sha := "0123456789abcdef0123456789abcdef01234567"
	if err := s.FinishRun(sp, in.RunID, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: sha}); err != nil {
		t.Fatal(err)
	}
	a, _ = s.AcceptanceResult(task.ID)
	if a.MergeSHA != sha || a.TargetBranch != "main" {
		t.Fatalf("merged: %+v", a)
	}
	if _, card := lastResultCard(t, s); card == nil || card.MergeSHA != sha {
		t.Fatalf("card copy: %+v", card)
	}
}

// C5: a task verified before T-328 (or never) has no structured result: the API answers with the old
// summary and an empty state instead of failing, and the task detail simply has none.
func TestAcceptanceMissingFallsBackToSummary(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greet", Bot: "demo-dev-1"})
	a, err := s.AcceptanceResult(task.ID)
	if err != nil || a.State != "" || len(a.Items) != 0 {
		t.Fatalf("none yet: %v %+v", err, a)
	}
	if got, _ := s.Task(task.ID); got.AcceptanceResult != nil {
		t.Fatalf("task detail: %+v", got.AcceptanceResult)
	}
	if _, err := s.AcceptanceResult("T-404"); err == nil {
		t.Fatal("unknown task")
	}
	// A run that dies without reporting does not stay "running" forever.
	ver := devToVerify(t, s, sp, task.ID)
	if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "failed", Summary: "准备验收失败：npm ci 报错"}); err != nil {
		t.Fatal(err)
	}
	a, _ = s.AcceptanceResult(task.ID)
	if a.State != "failed" || a.Summary == "" || len(a.Items) != 0 {
		t.Fatalf("setup failure: %+v", a)
	}
}
