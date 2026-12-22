package store_test

import (
	"fmt"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func threeQuestionPlan() *model.TechPlan {
	plan := samplePlan()
	plan.Questions = []model.PlanQuestion{
		{Question: "怎么迁移？", Options: []model.PlanOption{{Label: "分批", Recommended: true}, {Label: "一次性"}}},
		{Question: "保留旧接口吗？", Options: []model.PlanOption{{Label: "保留一个版本"}, {Label: "直接下线"}}},
		{Question: "谁来回滚？", Options: []model.PlanOption{{Label: "值班"}}},
	}
	return plan
}

func groupPlanCard(t *testing.T, s *store.Store, taskID string) string {
	t.Helper()
	msgs, _, err := s.MessagesPage("group:demo", 50, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range msgs {
		if m.Kind == "result" && m.Body["taskId"] == taskID && strings.HasPrefix(m.Author, "bot:") {
			return m.ID
		}
	}
	t.Fatalf("missing group plan card for %s", taskID)
	return ""
}

// C1 + C3: answers typed under the questions are kept per task, version and question; a partial
// answer keeps what was saved and leaves the other questions open.
func TestPlanAnswersSavedPerQuestion(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, _ := deliverPlan(t, s, sp, "迁移", threeQuestionPlan())

	if _, err := s.SavePlanAnswers(id, 1, []store.PlanCardAnswer{{Question: 1, Text: "分批"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SavePlanAnswers(id, 1, []store.PlanCardAnswer{{Question: 1, Text: "分批：每批 20 条"}, {Question: 3, Text: "值班"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SavePlanAnswers(id, 1, []store.PlanCardAnswer{{Question: 3, Text: " "}}); err != nil {
		t.Fatal(err)
	}
	task, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	answers := task.Plan.Answers
	if len(answers) != 1 || answers[0].Version != 1 || answers[0].Question != 1 || answers[0].Text != "分批：每批 20 条" || answers[0].QuestionText != "怎么迁移？" {
		t.Fatalf("answers = %+v", answers)
	}
	if task.State != "awaiting_approval" {
		t.Fatalf("saving answers must not send the plan back: %s", task.State)
	}

	if _, err := s.SavePlanAnswers(id, 2, []store.PlanCardAnswer{{Question: 1, Text: "x"}}); err == nil {
		t.Fatal("answers to a version that is not waiting must be refused")
	}
	if _, err := s.SavePlanAnswers(id, 1, []store.PlanCardAnswer{{Question: 4, Text: "x"}}); err == nil {
		t.Fatal("answers to a question the version does not have must be refused")
	}

	// Sending it back with one more answer: the saved answer travels too, and the next version keeps
	// only the question nobody answered.
	if _, err := s.RevisePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "分批：每批 20 条"}, {Question: 2, Text: "保留一个版本"}}); err != nil {
		t.Fatal(err)
	}
	task, _ = s.Task(id)
	if n := len(task.Plan.Answers); n != 2 {
		t.Fatalf("re-sent answer must replace, not duplicate: %+v", task.Plan.Answers)
	}
	run := nextPlanRun(t, s, sp, id)
	if !strings.Contains(run.Brief, "对应 v1:q1") || !strings.Contains(run.Brief, "对应 v1:q2") || strings.Contains(run.Brief, "对应 v1:q3") {
		t.Fatalf("brief = %s", run.Brief)
	}
	next := threeQuestionPlan()
	adopted := true
	for i, text := range []string{"分批：每批 20 条", "保留一个版本"} {
		next.AnswerOutcomes = append(next.AnswerOutcomes, model.PlanAnswerOutcome{AnswerID: rewriteAnswerID(t, run.Brief, text), AnsweredQuestions: []string{fmt.Sprintf("v1:q%d", i+1)}, Adopted: &adopted, Applied: "approach 第 1 段"})
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	task, _ = s.Task(id)
	if task.Plan.Version != 2 || len(task.Plan.Plan.Questions) != 1 || task.Plan.Plan.Questions[0].Question != "谁来回滚？" {
		t.Fatalf("v2 questions = %+v", task.Plan.Plan.Questions)
	}
	if len(task.Plan.Answers) != 2 || task.Plan.Answers[0].Version != 1 {
		t.Fatalf("earlier answers must stay visible: %+v", task.Plan.Answers)
	}
}

// C2: the same plan bot has two plans waiting; a reply quoting the older card goes to the older plan.
func TestPlanReplyQuotingOlderCard(t *testing.T) {
	s, sp := planRewriteSetup(t)
	older, olderPM := deliverPlan(t, s, sp, "迁移", threeQuestionPlan())
	newer, _ := deliverPlan(t, s, sp, "缓存", threeQuestionPlan())
	olderTask, _ := s.Task(older)
	newerTask, _ := s.Task(newer)
	if olderTask.BotID == "" || olderTask.BotID != newerTask.BotID {
		t.Fatalf("both plans should be with one bot: %q %q", olderTask.BotID, newerTask.BotID)
	}
	bot := olderTask.BotID

	m, err := s.PostUserReply("group:demo", "按分批来", bot, nil, groupPlanCard(t, s, older))
	if err != nil {
		t.Fatal(err)
	}
	if r := s.PlanReplyOf(m.ID); r == nil || r.TaskID != older || r.Version != 1 {
		t.Fatalf("group reply filed under %+v, want %s v1", r, older)
	}
	m, err = s.PostUserReply("pm:demo", "旧接口保留", bot, nil, olderPM)
	if err != nil {
		t.Fatal(err)
	}
	if r := s.PlanReplyOf(m.ID); r == nil || r.TaskID != older {
		t.Fatalf("PM chat reply filed under %+v, want %s", r, older)
	}
	// Without a quote, two waiting plans are ambiguous in the group: the reply is not filed under either.
	m, err = s.PostUserMessage("group:demo", "都按推荐来", bot)
	if err != nil {
		t.Fatal(err)
	}
	if r := s.PlanReplyOf(m.ID); r != nil {
		t.Fatalf("ambiguous group reply filed under %+v", r)
	}
	if waiting, _ := s.WaitingPlans("demo", bot); len(waiting) != 2 || waiting[0] != older {
		t.Fatalf("waiting = %v", waiting)
	}
	task, _ := s.Task(older)
	if len(task.Plan.Answers) != 2 || task.Plan.Answers[0].MessageID == "" {
		t.Fatalf("chat replies must show on the plan: %+v", task.Plan.Answers)
	}
	if task, _ := s.Task(newer); len(task.Plan.Answers) != 0 {
		t.Fatalf("newer plan got answers: %+v", task.Plan.Answers)
	}
}
