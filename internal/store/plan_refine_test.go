package store_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// T-651 C1/C2/C3: saved answers plus a typed one go to the plan bot in one click; the next version
// records where each landed and keeps only the question nobody answered.
func TestRefinePlanWithAnswers(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, _ := deliverPlan(t, s, sp, "迁移", threeQuestionPlan())

	if _, err := s.RefinePlanWithAnswers(id, 1, "补充一句", nil); err == nil || !strings.Contains(err.Error(), "至少一个问题") {
		t.Fatalf("refining without any answer must be refused: %v", err)
	}
	if task, _ := s.Task(id); task.State != "awaiting_approval" || len(task.Plan.Answers) != 0 {
		t.Fatalf("a refused refine must change nothing: %s %+v", task.State, task.Plan.Answers)
	}

	// One answer saved as a draft, one typed and sent with the click.
	if _, err := s.SavePlanAnswers(id, 1, []store.PlanCardAnswer{{Question: 1, Text: "分批"}}); err != nil {
		t.Fatal(err)
	}
	task, err := s.RefinePlanWithAnswers(id, 1, "注意夜间窗口", []store.PlanCardAnswer{{Question: 2, Text: "保留一个版本"}})
	if err != nil {
		t.Fatal(err)
	}
	if task.State != "ready" || len(task.Plan.Answers) != 3 {
		t.Fatalf("after refine: %s %+v", task.State, task.Plan.Answers)
	}
	msgs, _, _ := s.MessagesPage("group:demo", 20, "")
	if last := msgs[len(msgs)-1]; last.Author != "user" || !strings.Contains(last.Body["text"].(string), "2 / 3 个问题") {
		t.Fatalf("group note = %+v", last.Body)
	}

	// C4: a second click on the same version, or a click from a stale page, never dispatches again.
	for _, version := range []int{1, 0} {
		if _, err := s.RefinePlanWithAnswers(id, version, "", []store.PlanCardAnswer{{Question: 1, Text: "分批"}}); err == nil || !strings.Contains(err.Error(), "不会重复派发") {
			t.Fatalf("repeat refine of v%d: %v", version, err)
		}
	}

	run := nextPlanRun(t, s, sp, id)
	for _, want := range []string{"对应 v1:q1", "对应 v1:q2", "修改意见", "注意夜间窗口"} {
		if !strings.Contains(run.Brief, want) {
			t.Fatalf("brief lacks %q: %s", want, run.Brief)
		}
	}
	if _, err := s.RefinePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "分批"}}); err == nil || !strings.Contains(err.Error(), "正在写新版") {
		t.Fatalf("refine while the bot writes: %v", err)
	}
	next := threeQuestionPlan()
	yes, no := true, false
	next.AnswerOutcomes = []model.PlanAnswerOutcome{
		{AnswerID: rewriteAnswerID(t, run.Brief, "分批"), AnsweredQuestions: []string{"v1:q1"}, Adopted: &yes, Applied: "approach 第 1 段"},
		{AnswerID: rewriteAnswerID(t, run.Brief, "保留一个版本"), AnsweredQuestions: []string{"v1:q2"}, Adopted: &yes, Applied: "任务 2"},
		{AnswerID: rewriteAnswerID(t, run.Brief, "注意夜间窗口"), AnsweredQuestions: []string{}, Adopted: &no, Reason: "迁移不停机，不需要窗口"},
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	task, _ = s.Task(id)
	p := task.Plan.Plan
	if task.Plan.Version != 2 || len(p.Questions) != 1 || p.Questions[0].Question != "谁来回滚？" || len(p.ResolvedQuestions) != 2 {
		t.Fatalf("v2 questions %+v resolved %+v", p.Questions, p.ResolvedQuestions)
	}

	// The old version's page is now stale.
	if _, err := s.RefinePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "x"}}); err == nil || !strings.Contains(err.Error(), "旧版 v1") {
		t.Fatalf("refine of an old version: %v", err)
	}
}
