package store_test

import (
	"errors"
	"fmt"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func TestPlanApprovalRequiresCompletedCurrentVersion(t *testing.T) {
	s, sp := planRewriteSetup(t)
	id, pmCard := deliverPlan(t, s, sp, "迁移", threeQuestionPlan())
	refused := func(version int, code string) {
		t.Helper()
		_, err := s.ApproveTaskByUser(id, "user", version)
		var conflict *store.Error
		if !errors.As(err, &conflict) || conflict.Status != 409 || conflict.Code != code {
			t.Fatalf("approval v%d: got %v, want %s", version, err, code)
		}
		task, err := s.Task(id)
		if err != nil || len(task.Plan.Tasks) != 0 {
			t.Fatalf("refused approval created tasks: %+v, %v", task, err)
		}
	}

	refused(1, "PLAN_NEEDS_REFINEMENT")
	refused(0, "PLAN_NEEDS_REFINEMENT") // A legacy client uses the same gate.
	if _, err := s.SavePlanAnswers(id, 1, []store.PlanCardAnswer{
		{Question: 1, Text: "分批"}, {Question: 2, Text: "保留一个版本"}, {Question: 3, Text: "值班"},
	}); err != nil {
		t.Fatal(err)
	}
	task, err := s.Task(id)
	if err != nil || task.Plan.Approval.OpenQuestions != 0 || task.Plan.Approval.PendingAnswers != 3 {
		t.Fatalf("all answers saved: %+v, %v", task, err)
	}
	refused(1, "PLAN_NEEDS_REFINEMENT")
	if _, err := s.RefinePlanWithAnswers(id, 1, "", nil); err != nil {
		t.Fatal(err)
	}
	refused(1, "PLAN_REWRITING")
	run := nextPlanRun(t, s, sp, id)
	refused(1, "PLAN_REWRITING")

	// Replies received after the run has taken its input are still pending when it finishes.
	if _, err := s.PostUserReply("pm:demo", "增加迁移审计", "", nil, pmCard); err != nil {
		t.Fatal(err)
	}
	next := threeQuestionPlan()
	next.Questions = append(next.Questions, model.PlanQuestion{Question: "审计保留多久？", Options: []model.PlanOption{{Label: "30 天"}}})
	yes, no := true, false
	for i, text := range []string{"分批", "保留一个版本", "值班"} {
		next.AnswerOutcomes = append(next.AnswerOutcomes, model.PlanAnswerOutcome{
			AnswerID: rewriteAnswerID(t, run.Brief, text), AnsweredQuestions: []string{fmt.Sprintf("v1:q%d", i+1)}, Adopted: &yes, Applied: "写入迁移方案",
		})
	}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: next}); err != nil {
		t.Fatal(err)
	}
	refused(1, "PLAN_VERSION_CHANGED")
	refused(2, "PLAN_NEEDS_REFINEMENT")
	task, err = s.Task(id)
	if err != nil || task.Plan.Approval.OpenQuestions != 1 || task.Plan.Approval.PendingAnswers != 1 {
		t.Fatalf("new question and late PM reply: %+v, %v", task, err)
	}

	if _, err := s.PostUserReply("group:demo", "审计保留 30 天", "", nil, taskPlanCard(t, s, id, "group:demo")); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RefinePlanWithAnswers(id, 2, "", nil); err != nil {
		t.Fatalf("chat replies can be sent for refinement without card answers: %v", err)
	}
	run = nextPlanRun(t, s, sp, id)
	final := samplePlan()
	final.Tasks[0].Title = "按新版执行迁移"
	final.Tasks[1].Deps = []string{final.Tasks[0].Title}
	final.AnswerOutcomes = append(next.AnswerOutcomes,
		model.PlanAnswerOutcome{AnswerID: rewriteAnswerID(t, run.Brief, "增加迁移审计"), Adopted: &no, Reason: "复用现有审计"},
		model.PlanAnswerOutcome{AnswerID: rewriteAnswerID(t, run.Brief, "审计保留 30 天"), AnsweredQuestions: []string{"v2:q1"}, Adopted: &yes, Applied: "审计保留策略"},
	)
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: final}); err != nil {
		t.Fatal(err)
	}
	refused(2, "PLAN_VERSION_CHANGED")
	refused(0, "PLAN_VERSION_CHANGED")
	done, err := s.ApproveTaskByUser(id, "user", 3)
	if err != nil || done.State != "done" || len(done.Plan.Tasks) != 2 {
		t.Fatalf("final approval: %+v, %v", done, err)
	}
	dev, err := s.Task(done.Plan.Tasks[0])
	if err != nil || dev.Title != final.Tasks[0].Title {
		t.Fatalf("created from wrong version: %+v, %v", dev, err)
	}
}

func taskPlanCard(t *testing.T, s *store.Store, taskID, conversationID string) string {
	t.Helper()
	msgs, _, err := s.MessagesPage(conversationID, 50, "")
	if err != nil {
		t.Fatal(err)
	}
	for i := len(msgs) - 1; i >= 0; i-- {
		if m := msgs[i]; m.Kind == "result" && m.Body["taskId"] == taskID {
			return m.ID
		}
	}
	t.Fatalf("missing plan card for %s", taskID)
	return ""
}
