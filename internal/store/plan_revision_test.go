package store_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func twoDecisionPlan() *model.TechPlan {
	p := samplePlan()
	p.Questions = []model.PlanQuestion{
		{Question: "收藏数据放哪？", Options: []model.PlanOption{{Label: "SQLite", Recommended: true}, {Label: "Redis"}}},
		{Question: "旧收藏怎么处理？", Options: []model.PlanOption{{Label: "迁移后删除", Recommended: true}, {Label: "保留"}}},
	}
	return p
}

func outcome(id int64, applied string, refs ...string) model.PlanAnswerOutcome {
	yes := true
	return model.PlanAnswerOutcome{AnswerID: id, AnsweredQuestions: refs, Adopted: &yes, Applied: applied}
}

// section returns the brief from heading up to the next "## " heading.
func section(brief, heading string) string {
	i := strings.Index(brief, "## "+heading)
	if i < 0 {
		return ""
	}
	rest := brief[i+len(heading)+3:]
	if j := strings.Index(rest, "\n## "); j >= 0 {
		rest = rest[:j]
	}
	return rest
}

// C1: two rounds confirm two different trade-offs; the third version's input carries both decisions and
// their questions, and the third version records where each one landed.
func TestPlanRevisionKeepsEarlierDecisions(t *testing.T) {
	s, sp := planRewriteSetup(t)
	v1 := twoDecisionPlan()
	id, _ := deliverPlan(t, s, sp, "收藏", v1)
	const first, second = "SQLite", "迁移后删除：保留一周备份"
	if _, err := s.RevisePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: first}}); err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, id)
	v2 := twoDecisionPlan() // the bot repeats the answered question; the server drops it
	v2.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(rewriteAnswerID(t, run.Brief, first), "数据变更 favorites 表建在 SQLite", "v1:q1")}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v2}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.Task(id)
	if task.Plan.Version != 2 || len(task.Plan.Plan.Questions) != 1 || task.Plan.Plan.Questions[0].Question != "旧收藏怎么处理？" {
		t.Fatalf("v2 questions: %+v", task.Plan.Plan.Questions)
	}
	if r := task.Plan.Plan.ResolvedQuestions; len(r) != 1 || r[0].Question != "收藏数据放哪？" || r[0].Applied == "" {
		t.Fatalf("v2 resolved: %+v", r)
	}

	if _, err := s.RevisePlanWithAnswers(id, 2, "", []store.PlanCardAnswer{{Question: 1, Text: second}}); err != nil {
		t.Fatal(err)
	}
	run = nextPlanRun(t, s, sp, id)
	for _, want := range []string{first, second, "收藏数据放哪？", "旧收藏怎么处理？", "对应 v2:q1", "已回答 v1:q1", "上一版已采纳，落在：数据变更 favorites 表建在 SQLite", "上一版方案（v2）"} {
		if !strings.Contains(run.Brief, want) {
			t.Fatalf("v3 input misses %q:\n%s", want, run.Brief)
		}
	}
	decided := section(run.Brief, "已确认的决定")
	if !strings.Contains(decided, "v1:q1「收藏数据放哪？」") || !strings.Contains(decided, "落在：数据变更 favorites 表建在 SQLite") {
		t.Fatalf("decisions so far: %q", decided)
	}
	v3 := samplePlan()
	v3.AnswerOutcomes = []model.PlanAnswerOutcome{
		outcome(rewriteAnswerID(t, run.Brief, first), "数据变更 favorites 表建在 SQLite", "v1:q1"),
		outcome(rewriteAnswerID(t, run.Brief, second), "任务 2「迁移旧收藏」：迁移后删除并留一周备份", "v2:q1"),
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v3}); err != nil {
		t.Fatal(err)
	}
	task, _ = s.Task(id)
	p := task.Plan.Plan
	if task.Plan.Version != 3 || len(p.Questions) != 0 || len(p.ResolvedQuestions) != 2 {
		t.Fatalf("v3: version %d, questions %+v, resolved %+v", task.Plan.Version, p.Questions, p.ResolvedQuestions)
	}
	want := map[string]string{"收藏数据放哪？": "SQLite", "旧收藏怎么处理？": "迁移旧收藏"}
	for _, r := range p.ResolvedQuestions {
		if !r.Adopted || !strings.Contains(r.Applied, want[r.Question]) {
			t.Fatalf("decision without its place in v3: %+v", r)
		}
	}
	if r := p.ResolvedQuestions[1]; strings.Join(r.Refs, ",") != "v2:q1" || r.Answer != second {
		t.Fatalf("second decision should point at the question it answered: %+v", r)
	}
}

// C2: after a change request, a rewrite fails and is retried: the retry keeps the request and gets the
// failure reason in its own section.
func TestPlanRetryKeepsFeedbackAndFailure(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, _ := deliverPlan(t, s, sp, "收藏", twoDecisionPlan())
	const feedback = "迁移要能回滚到上一版"
	if _, err := s.RevisePlan(id, feedback); err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, id)
	const why = "plan.json 不是合法的 JSON（第 3 行缺逗号）"
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", Summary: why}); err != nil {
		t.Fatal(err)
	}
	run = nextPlanRun(t, s, sp, id)
	failure := section(run.Brief, "上一轮没写成的原因")
	if !strings.Contains(failure, why) || strings.Contains(failure, feedback) {
		t.Fatalf("failure section: %q", failure)
	}
	answers := section(run.Brief, "用户对本方案的回答（原文）")
	if !strings.Contains(answers, "修改意见）\n"+feedback) || strings.Contains(answers, why) {
		t.Fatalf("answers section: %q", answers)
	}
	if !strings.Contains(run.Brief, "上一版方案（v1）") || !strings.Contains(section(run.Brief, "上一版仍未决的问题"), "旧收藏怎么处理？") {
		t.Fatalf("retry misses the previous version: %s", run.Brief)
	}
	v2 := twoDecisionPlan()
	v2.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(rewriteAnswerID(t, run.Brief, feedback), "数据变更的 rollback 写了回滚脚本")}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v2}); err != nil {
		t.Fatal(err)
	}
	if task, _ := s.Task(id); task.Plan.Version != 2 || task.Plan.Plan.AnswerOutcomes[0].Applied == "" {
		t.Fatalf("retry did not complete: %+v", task.Plan)
	}
	// Once a version is written the failure is history: the next rewrite does not see it.
	if _, err := s.RevisePlan(id, "再看看"); err != nil {
		t.Fatal(err)
	}
	if run = nextPlanRun(t, s, sp, id); strings.Contains(run.Brief, why) {
		t.Fatalf("stale failure in a fresh rewrite: %s", run.Brief)
	}
}

// C3: an answered question whose trade-off has not changed is resolved and leaves the open list; it can
// only come back with the reason it needs confirming again.
func TestPlanAnsweredQuestionResolved(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, _ := deliverPlan(t, s, sp, "收藏", twoDecisionPlan())
	if _, err := s.RevisePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "SQLite"}}); err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, id)
	answer := rewriteAnswerID(t, run.Brief, "SQLite")
	v2 := twoDecisionPlan()
	v2.Questions[0].Question = "收藏数据放哪 ?"
	v2.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(answer, "", "v1:q1")}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v2}); err != nil {
		t.Fatal(err)
	}
	if task, _ := s.Task(id); task.Plan.Version != 1 || !strings.Contains(task.LastReport, "applied") {
		t.Fatalf("an adopted answer without its place should be sent back: %+v", task)
	}
	run = nextPlanRun(t, s, sp, id)
	if !strings.Contains(section(run.Brief, "上一轮没写成的原因"), "applied") {
		t.Fatalf("retry misses why: %s", run.Brief)
	}
	v2.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(answer, "approach 第 1 段", "v1:q1")}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v2}); err != nil {
		t.Fatal(err)
	}
	task, _ := s.Task(id)
	p := task.Plan.Plan
	if task.Plan.Version != 2 || len(p.Questions) != 1 || p.Questions[0].Question != "旧收藏怎么处理？" {
		t.Fatalf("answered question must leave the open list: %+v", p.Questions)
	}
	if len(p.ResolvedQuestions) != 1 || p.ResolvedQuestions[0].Refs[0] != "v1:q1" || p.ResolvedQuestions[0].AnswerIDs[0] != answer {
		t.Fatalf("answered question must be marked resolved: %+v", p.ResolvedQuestions)
	}

	// Asking it again needs the new situation spelled out.
	if _, err := s.RevisePlanWithAnswers(id, 2, "", []store.PlanCardAnswer{{Question: 1, Text: "迁移后删除"}}); err != nil {
		t.Fatal(err)
	}
	run = nextPlanRun(t, s, sp, id)
	second := rewriteAnswerID(t, run.Brief, "迁移后删除")
	v3 := twoDecisionPlan()
	v3.Questions[0].Reopens = []string{"v1:q1"}
	v3.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(answer, "approach 第 1 段", "v1:q1"), outcome(second, "任务 2", "v2:q1")}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v3}); err != nil {
		t.Fatal(err)
	}
	if task, _ := s.Task(id); task.Plan.Version != 2 || !strings.Contains(task.LastReport, "reopen_reason") {
		t.Fatalf("asking again without a reason should be sent back: %+v", task)
	}
	run = nextPlanRun(t, s, sp, id)
	const reason = "SQLite 在多机部署下要共享文件，取舍条件变了"
	v3.Questions[0].ReopenReason = reason
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: v3}); err != nil {
		t.Fatal(err)
	}
	task, _ = s.Task(id)
	p = task.Plan.Plan
	if task.Plan.Version != 3 || len(p.Questions) != 1 || p.Questions[0].ReopenReason != reason {
		t.Fatalf("reopened question should stay open with its reason: %+v", p.Questions)
	}
	if len(p.ResolvedQuestions) != 1 || p.ResolvedQuestions[0].Question != "旧收藏怎么处理？" {
		t.Fatalf("resolved list: %+v", p.ResolvedQuestions)
	}
}
