package store_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

func samplePlan() *model.TechPlan {
	return &model.TechPlan{
		Journey:  &model.Journey{Text: "长按一条消息点收藏 → 打开收藏页 → 看到这条消息"},
		Summary:  "加一张 favorites 表，API 两个接口，分两个任务做",
		Approach: "新表 + 唯一索引；接口在 internal/api/fav.go",
		API:      []model.PlanAPIChange{{Method: "POST", Path: "/api/v1/favorites", Change: "add"}},
		Data:     []model.PlanDataChange{{Entity: "favorites", Change: "新表", Migration: "schema_v99.sql", Rollback: "drop table"}},
		Tasks: []model.PlanTask{
			{Title: "收藏表和迁移", Brief: "建表", Size: "small", Criteria: []string{"当迁移跑完时，应有 favorites 表"},
				Checks: []model.PlanCheck{{Criterion: 1, Run: "go test ./internal/store -run TestFavorites"}}},
			{Title: "收藏接口", Brief: "两个接口", Deps: []string{"收藏表和迁移"}, Criteria: []string{"当 POST 收藏时，应返回 201", "当重复收藏时，应幂等"},
				Checks: []model.PlanCheck{{Criterion: 1, URL: "/api/v1/favorites", Contains: []string{"id"}}, {Criterion: 2, Manual: "人工判断重复请求的行为"}}},
		},
	}
}

// PM asks for a plan → the plan bot writes it read-only on the large rung → he sends it back once →
// v2 → he approves → the plan's tasks become dev tasks with their criteria, checks and order.
func TestTechnicalPlanFlow(t *testing.T) {
	s, _, vps, _ := spaceSetup(t)
	s.AssignSpace("demo", vps)
	if _, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏功能后端", Brief: "x", Reason: "要加表"}); err == nil {
		t.Fatal("no plan bot: refused")
	}
	bot, err := s.AddBot("demo", "plan", "方案", "claude")
	if err != nil {
		t.Fatal(err)
	}
	ladder := map[string]model.ModelTier{"large": {Model: "opus", Effort: "max"}}
	s.UpdateBot(bot.ID, store.BotPatch{Tiers: &ladder})
	task, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏功能后端", Brief: "消息可以收藏，要存库", Criteria: []string{"当收藏一条消息时，应能在收藏夹里看到"}, Reason: "要加表和接口", By: "pm"})
	if err != nil || task.Kind != "plan" || task.State != "ready" {
		t.Fatalf("plan task: %+v %v", task, err)
	}
	// Only a space that knows plan runs takes it.
	if r, _ := s.NextRun(vps); r != nil {
		t.Fatalf("an older space took the plan: %+v", r)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "new", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot(bot.ID, store.BotPatch{Engine: &claude, EngineSpace: &sp, Tiers: &ladder}); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Kind != "plan" || !run.Engine.ReadOnly || run.Engine.Model != "opus" || run.Engine.Effort != "max" {
		t.Fatalf("plan run: %v %+v", err, run)
	}
	for _, want := range []string{"消息可以收藏", store.OutPlaceholder + "/plan.json", "不要改仓库", "checks"} {
		if !strings.Contains(run.Brief, want) {
			t.Fatalf("brief misses %q:\n%s", want, run.Brief)
		}
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: samplePlan()}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "awaiting_approval" || got.Plan == nil || got.Plan.Version != 1 || got.Plan.Effort != "max" {
		t.Fatalf("after v1: %+v", got)
	}
	// Sent back with what to change: v2 is written with his words in the brief.
	if _, err := s.RevisePlan(task.ID, "迁移要能回滚"); err != nil {
		t.Fatal(err)
	}
	run, _ = s.NextRun(sp)
	if run == nil || run.Kind != "plan" || !strings.Contains(run.Brief, "迁移要能回滚") {
		t.Fatalf("v2 run: %+v", run)
	}
	v2 := samplePlan()
	adopted := true
	v2.AnswerOutcomes = []model.PlanAnswerOutcome{{AnswerID: rewriteAnswerID(t, run.Brief, "迁移要能回滚"), Adopted: &adopted, Applied: "approach 第 1 段"}}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v2}); err != nil {
		t.Fatal(err)
	}
	if got, _ = s.Task(task.ID); got.Plan.Version != 2 {
		t.Fatalf("v2: %+v", got.Plan)
	}
	// Approve: the dev tasks come from the plan.
	done, err := s.TaskAction(task.ID, "approve")
	if err != nil || done.State != "done" {
		t.Fatalf("approve: %+v %v", done, err)
	}
	if _, err := s.TaskAction(task.ID, "approve"); err == nil {
		t.Fatal("approving twice must not create the tasks twice")
	}
	got, _ = s.Task(task.ID)
	if len(got.Plan.Tasks) != 2 {
		t.Fatalf("plan tasks: %+v", got.Plan)
	}
	table, _ := s.Task(got.Plan.Tasks[0])
	api, _ := s.Task(got.Plan.Tasks[1])
	if table.Kind != "dev" || len(table.Checks) != 1 || table.Checks[0].Run == "" || table.Checks[0].Criteria[0] != "C1" {
		t.Fatalf("table task: %+v", table)
	}
	if len(api.Deps) == 0 || api.Deps[len(api.Deps)-1] != table.ID || len(api.Criteria) != 2 || api.Checks[0].HTTP == nil {
		t.Fatalf("api task: %+v", api)
	}
	if !strings.Contains(api.Brief, "已确认的技术方案") || !strings.Contains(api.Brief, "favorites") {
		t.Fatalf("api brief:\n%s", api.Brief)
	}
	// The plan's checks prove its criteria: verification covers C1 of the table task.
	v := flow.Judge(table.Criteria, []flow.CheckResult{{ID: "c1", Status: "pass", Criteria: []string{"C1"}}}, false)
	if !v.Verified() {
		t.Fatalf("plan checks must prove the criteria: %+v", v)
	}
}

// A plan run that hands back nothing usable goes back to the plan bot with the reason.
func TestIncompletePlanIsRedone(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	code, _ := s.CreateInvite()
	sp, _, _ := s.JoinSpace(code, "new", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	s.AssignSpace("demo", sp)
	if _, err := s.AddBoundBot("demo", "plan", "方案", sp, "claude"); err != nil {
		t.Fatal(err)
	}
	task, _ := s.CreatePlanTask("demo", store.NewPlan{Title: "x", Brief: "y", Reason: "z"})
	run, _ := s.NextRun(sp)
	s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: &model.TechPlan{Summary: "只有摘要"}})
	got, _ := s.Task(task.ID)
	if got.State != "ready" || !strings.Contains(got.LastReport, "方案不完整") {
		t.Fatalf("task = %+v", got)
	}
}

func TestPlanTaskLimitOnRewrite(t *testing.T) {
	s, sp := planRewriteSetup(t)
	task, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏", Brief: "消息可以收藏"})
	if err != nil {
		t.Fatal(err)
	}
	checkBrief := func(run *store.RunSpec) {
		t.Helper()
		for _, want := range []string{"tasks 只放能派给开发 bot 的任务", "整个数组共 1 到 8 项，每个元素都计入总数",
			"纯联调写入相应开发项的 criteria/checks", "独立派发的设计、调研留在方案正文", "由现有设计或调查入口处理"} {
			if !strings.Contains(run.Brief, want) {
				t.Errorf("plan brief misses %q", want)
			}
		}
	}
	run := nextPlanRun(t, s, sp, task.ID)
	checkBrief(run)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: samplePlan()}); err != nil {
		t.Fatal(err)
	}

	const answer = "  先验证迁移，再开放收藏。\n保留旧数据。  "
	if _, err := s.RevisePlan(task.ID, answer); err != nil {
		t.Fatal(err)
	}
	run = nextPlanRun(t, s, sp, task.ID)
	checkBrief(run)
	answerID := rewriteAnswerID(t, run.Brief, answer)

	next := samplePlan()
	for i := 3; i <= 8; i++ {
		step := next.Tasks[0]
		step.Title = fmt.Sprintf("收藏功能步骤 %d", i)
		step.Deps = []string{next.Tasks[0].Title}
		next.Tasks = append(next.Tasks, step)
	}
	next.Tasks = append(next.Tasks, model.PlanTask{Title: "纯联调", Criteria: []string{"当联调完成时，应能读取收藏"}})
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	got, err := s.Task(task.ID)
	if err != nil || got.State != "ready" || got.Plan.Version != 1 || len(got.Plan.Tasks) != 0 {
		t.Fatalf("over-limit rewrite should be retried: %+v, %v", got, err)
	}
	for _, want := range []string{"实际有 9 项", "允许 1 到 8 项", "合并相关开发项", "把纯联调并入 criteria/checks", "更新 deps"} {
		if !strings.Contains(got.LastReport, want) {
			t.Errorf("last report misses %q: %s", want, got.LastReport)
		}
	}
	run = nextPlanRun(t, s, sp, task.ID)
	if !strings.Contains(run.Brief, got.LastReport) || rewriteAnswerID(t, run.Brief, answer) != answerID {
		t.Fatalf("retry lost the report or the original answer: %s", run.Brief)
	}

	next.Tasks[1].Criteria = append(next.Tasks[1].Criteria, next.Tasks[8].Criteria[0])
	next.Tasks[1].Checks = append(next.Tasks[1].Checks, model.PlanCheck{Criterion: 3, Run: "go test ./internal/store -run TestFavoritesIntegration"})
	next.Tasks = next.Tasks[:8]
	adopted := true
	next.AnswerOutcomes = []model.PlanAnswerOutcome{{AnswerID: answerID, Adopted: &adopted, Applied: "先迁移，再开放收藏接口"}}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	got, err = s.Task(task.ID)
	if err != nil || got.State != "awaiting_approval" || got.Plan.Version != 2 || len(got.Plan.Tasks) != 0 {
		t.Fatalf("resubmission should wait for approval: %+v, %v", got, err)
	}
	done, err := s.ApproveTaskByUser(task.ID, "user", 2)
	if err != nil || done.State != "done" || len(done.Plan.Tasks) != 8 {
		t.Fatalf("approve eight tasks: %+v, %v", done, err)
	}
	for i, id := range done.Plan.Tasks {
		dev, err := s.Task(id)
		step := next.Tasks[i]
		var machine []model.PlanCheck
		for _, check := range step.Checks {
			if check.Manual != "" {
				if err == nil && !strings.Contains(dev.Brief, check.Manual) {
					t.Errorf("task %s lost the manual check", id)
				}
				continue
			}
			machine = append(machine, check)
		}
		if err != nil || dev.Kind != "dev" || dev.Title != step.Title || len(dev.Checks) != len(machine) {
			t.Fatalf("created task %d: %+v, %v", i+1, dev, err)
		}
		var criteria []string
		for _, criterion := range dev.Criteria {
			criteria = append(criteria, criterion.Text)
		}
		if !slices.Equal(criteria, step.Criteria) {
			t.Errorf("task %s criteria: got %v, want %v", id, criteria, step.Criteria)
		}
		for j, check := range dev.Checks {
			want := machine[j]
			if check.Run != want.Run || !slices.Equal(check.Criteria, []string{fmt.Sprintf("C%d", want.Criterion)}) {
				t.Errorf("task %s check %d: got %+v, want %+v", id, j+1, check, want)
			}
		}
		if i > 0 && !slices.Equal(dev.Deps, []string{done.Plan.Tasks[0]}) {
			t.Errorf("task %s deps: got %v, want [%s]", id, dev.Deps, done.Plan.Tasks[0])
		}
	}
}
