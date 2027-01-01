package store_test

import (
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// A verify bot on an agent engine gets the criteria no check covers, read-only, with a verdict brief.
func TestVerifyRunCarriesEveryCriterionForAIVerifyBot(t *testing.T) {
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
	if len(ver.Criteria) != 2 {
		t.Fatalf("every criterion, checked or not, goes to the AI verify bot: %+v", ver.Criteria)
	}
	if !ver.Engine.ReadOnly || ver.Engine.Key != "claude" || ver.Engine.MaxMinutes < store.VerifyAIMinutes {
		t.Fatalf("engine = %+v", ver.Engine)
	}
	if !strings.Contains(ver.Brief, store.VerdictFile) || !strings.Contains(ver.Brief, "C2：当打开首页时，应看到问候语") || !strings.Contains(ver.Brief, "C1：") {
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

// The AI verify bot gets the rules for verify and the task's change areas, and is told how they count.
func TestVerifyRunCarriesRules(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		".cadora/rules/web-overflow.md": "---\ndomain: web/layout\nroles: [dev, verify]\npaths: [\"web/src/\"]\nassert: 五档视口下页面没有横向溢出\ncheck: todo\n---\n# 不横向溢出\n\n白名单：看板列。\n",
		".cadora/rules/db.md":           "---\ndomain: db/migration\nroles: [verify]\npaths: [\"internal/store/schema_v*\"]\nassert: 已发布的迁移不改\ncheck: todo\n---\n# 迁移\n\n只新增。\n",
	}
	if err := s.SaveKnowledge(sp, "demo", "c0ffee", files, false); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "页面", Bot: "demo-dev-1", Areas: []string{"web/src/pages/home.tsx"},
		Criteria: []model.Criterion{{Text: "当打开首页时，应看到问候语"}}})
	if err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	if !strings.Contains(ver.Brief, "rule/web-overflow：五档视口下页面没有横向溢出") || strings.Contains(ver.Brief, "已发布的迁移不改") {
		t.Fatalf("verify brief rules:\n%s", ver.Brief)
	}
	if !strings.Contains(ver.Brief, "规则编号") || strings.Index(ver.Brief, "rule/web-overflow") > strings.Index(ver.Brief, "## 判断标准") {
		t.Fatalf("rules must come before how to judge, with how they count:\n%s", ver.Brief)
	}
	if ver.Knowledge == nil || len(ver.Knowledge.Full) == 0 {
		t.Fatalf("knowledge use not recorded: %+v", ver.Knowledge)
	}
}

// A task verified with the recipe it changed itself set its own terms: neither auto-merge nor PM's sign-off
// lands it, the person does.
func TestOwnRecipeWaitsForThePerson(t *testing.T) {
	for _, settings := range []string{`{"autoMerge":true}`, `{"autoMerge":false}`} {
		s, _, sp, _ := spaceSetup(t)
		s.AssignSpace("demo", sp)
		s.SaveSettings("demo", []byte(settings))
		task, _ := s.CreateTask("demo", store.NewTask{Title: "修配方", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当验收时，应能起服务"}}})
		ver := devToVerify(t, s, sp, task.ID)
		s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", OwnRecipe: "目标分支的配方起不来服务",
			Checks: []flow.CheckResult{{ID: "c1", Status: "pass", Criteria: []string{"C1"}}}})
		got, _ := s.Task(task.ID)
		if got.State != "awaiting_merge" || !strings.Contains(got.Summary, "按任务自己改的配方验收") {
			t.Fatalf("%s: state = %s, summary = %q", settings, got.State, got.Summary)
		}
		msgs, _ := s.Messages("pm:demo")
		if len(msgs) == 0 || msgs[len(msgs)-1].Body["actions"] == nil {
			t.Fatalf("%s: the person got no merge card", settings)
		}
	}
}
