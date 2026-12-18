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
	detail, err := s.BotDetail("demo-verify-1")
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.ActiveTaskIDs) != 1 || detail.ActiveTaskIDs[0] != task.ID {
		t.Fatalf("the verifier's active tasks must include the run on the developer's task: %v", detail.ActiveTaskIDs)
	}
	if err := s.DeleteBot(detail.ID); code(err) != "BOT_BUSY" {
		t.Fatalf("deleting the verifier during its run: %v", err)
	}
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
	msgs, _ := s.Messages("group:demo")
	last := msgs[len(msgs)-1]
	if h, _ := last.Body["headline"].(string); h != task.Title+" 存在未覆盖的验收项，已暂缓自动合并" {
		t.Fatalf("headline = %q", h)
	}
}

func TestVerificationScreenshotOwnership(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	var previous string
	for i := 0; i < 2; i++ {
		task, err := s.CreateTask("demo", store.NewTask{Title: "Inbox", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "收到待合并卡"}}})
		if err != nil {
			t.Fatal(err)
		}
		ver := devToVerify(t, s, sp, task.ID)
		add := func(name string) string {
			id, err := s.AddArtifact(sp, ver.RunID, name, []byte("image"))
			if err != nil {
				t.Fatal(err)
			}
			return id
		}
		id := add("visual-0-390-false.png")
		shots := []model.Screenshot{{Name: "待合并卡", Viewport: 390, ArtifactID: id}, {Name: "home", Viewport: 375, ArtifactID: add("home-375.png")}}
		if previous != "" {
			shots = append(shots, model.Screenshot{Name: "其他任务", ArtifactID: previous})
		}
		err = s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Screenshots: shots, Checks: []flow.CheckResult{{ID: "card", Status: "pass", Criteria: []string{"C1"}}}})
		if err != nil {
			t.Fatal(err)
		}
		v, err := s.LatestVerification(task.ID)
		if err != nil || v == nil || len(v.Screenshots) != 1 || v.Screenshots[0].ArtifactID != id || v.ScreenshotIssue == "" {
			t.Fatalf("verification %+v %v", v, err)
		}
		previous = id
	}
}
