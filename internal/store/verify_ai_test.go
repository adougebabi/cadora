package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// A verify bot on an agent engine gets the criteria no check covers, read-only, with a verdict brief.
func TestVerifyRunCarriesUncheckedCriteriaForAIVerifyBot(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "Greeting", Bot: "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当请求 /api/hello 时，应返回 hi"}, {Text: "当打开首页时，应看到问候语"}},
		Checks:   []model.Check{{ID: "c1", HTTP: &model.HTTPCheck{URL: "/api/hello", Has: []string{"hi"}}, Criteria: []string{"C1"}}}})
	if err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	if len(ver.Criteria) != 1 || ver.Criteria[0].ID != "C2" {
		t.Fatalf("only the unchecked criterion goes to the AI verify bot: %+v", ver.Criteria)
	}
	if !ver.Engine.ReadOnly || ver.Engine.Key != "claude" || ver.Engine.MaxMinutes < store.VerifyAIMinutes {
		t.Fatalf("engine = %+v", ver.Engine)
	}
	if !strings.Contains(ver.Brief, store.VerdictFile) || !strings.Contains(ver.Brief, "C2：当打开首页时，应看到问候语") || strings.Contains(ver.Brief, "C1：") {
		t.Fatalf("brief:\n%s", ver.Brief)
	}
	// Both proved: a full pass.
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "c1", Status: "pass", Criteria: []string{"C1"}}, {ID: "ai-C2", Status: "pass", Criteria: []string{"C2"}, AI: true, Summary: "截图里有问候语"}}})
	got, _ := s.Task(task.ID)
	if got.State != "awaiting_merge" || got.Criteria[1].Status != "pass" || got.AcceptanceResult == nil || got.AcceptanceResult.Unverified != 0 {
		t.Fatalf("task = %+v", got)
	}
}

// The script verify bot only runs checks: no AI part in the spec.
func TestScriptVerifyBotRunsChecksOnly(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greeting", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开首页时，应看到问候语"}}})
	ver := devToVerify(t, s, sp, task.ID)
	if len(ver.Criteria) != 0 || ver.Engine.ReadOnly {
		t.Fatalf("script verify bot: %+v", ver)
	}
}

// Nothing failed but a criterion is unverified: never merged on its own, the person is asked.
func TestUnverifiedCriteriaNeverAutoMerge(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SaveSettings("demo", []byte(`{"autoMerge":true}`))
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Greeting", Bot: "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当请求 /api/hello 时，应返回 hi"}, {Text: "当打开首页时，应看到问候语"}}})
	ver := devToVerify(t, s, sp, task.ID)
	s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
		{ID: "vet", Status: "pass"}, {ID: "c1", Status: "pass", Criteria: []string{"C1"}}, {ID: "ai-C2", Status: "unverified", Criteria: []string{"C2"}, AI: true, Summary: "要登录才能看到"}}})
	got, _ := s.Task(task.ID)
	if got.State != "awaiting_merge" || got.Criteria[1].Status != "unverified" {
		t.Fatalf("task = %+v", got)
	}
	if a := got.AcceptanceResult; a == nil || a.State != "passed" || a.Unverified != 1 {
		t.Fatalf("acceptance = %+v", got.AcceptanceResult)
	}
	msgs, _ := s.Messages("pm:demo")
	last := msgs[len(msgs)-1]
	if h, _ := last.Body["headline"].(string); !strings.Contains(h, "1 条验收标准没有被验证") || !strings.Contains(h, "没有自动合并") {
		t.Fatalf("headline = %q", h)
	}
}
