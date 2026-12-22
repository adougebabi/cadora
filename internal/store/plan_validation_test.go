package store_test

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func TestPlanValidationRepairs(t *testing.T) {
	for _, passLast := range []bool{false, true} {
		name := "park after third repair"
		if passLast {
			name = "validate third repair before stopping"
		}
		t.Run(name, func(t *testing.T) {
			s, sp := planRewriteSetup(t)
			id, card := deliverPlan(t, s, sp, "收藏", twoDecisionPlan())
			if _, err := s.SaveSettings("demo", json.RawMessage(`{"reworkCap":1,"taskMaxRuns":2}`)); err != nil {
				t.Fatal(err)
			}
			const answer = "  改用 SQLite。\n写明回滚步骤。  "
			const late = "修订开始后才到的答复"
			if _, err := s.RevisePlanWithAnswers(id, 1, "", []store.PlanCardAnswer{{Question: 1, Text: answer}}); err != nil {
				t.Fatal(err)
			}
			run := nextPlanRun(t, s, sp, id)
			through := run.PlanAnswerThrough
			answerID := rewriteAnswerID(t, run.Brief, answer)
			ref := "v1:q1"
			p := samplePlan()
			p.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(answerID, "写入方案", ref)}
			good, err := json.Marshal(p)
			if err != nil {
				t.Fatal(err)
			}
			p.AnswerOutcomes[0].AnsweredQuestions = nil
			missingRef, err := json.Marshal(p)
			if err != nil {
				t.Fatal(err)
			}
			badFields := strings.Replace(string(good), `"title":`, `"bot":null,"kind":"dev","title":`, 1)
			p.AnswerOutcomes[0].AnsweredQuestions = []string{ref}
			p.Tasks[1].Checks = p.Tasks[1].Checks[:1]
			uncovered, err := json.Marshal(p)
			if err != nil {
				t.Fatal(err)
			}
			drafts := []struct{ raw, report string }{
				{string(missingRef), "answered_questions 缺少已回答题号 v1:q1"},
				{badFields, `包含禁止的字段 ["bot" "kind"]`},
				{string(uncovered), "第 2 个任务的第 2 条验收标准缺少机器检查或人工判断说明"},
				{`{"tasks":[`, "plan.json 不是合法的 JSON（unexpected end of JSON input）"},
			}
			if passLast {
				drafts[3].raw = string(good)
			}
			if _, err := s.PostUserReply("pm:demo", late, "", nil, card); err != nil {
				t.Fatal(err)
			}
			before, err := s.Task(id)
			if err != nil {
				t.Fatal(err)
			}
			var report string
			for i, draft := range drafts {
				if run.PlanAnswerThrough != through || strings.Contains(run.Brief, late) ||
					!strings.Contains(run.Brief, report) || rewriteAnswerID(t, run.Brief, answer) != answerID {
					t.Fatalf("draft %d changed the answer snapshot or lost the report: %s", i, run.Brief)
				}
				raw := []byte(draft.raw)
				result := store.RunResult{Outcome: "succeeded", PlanDraft: &raw}
				if err := s.FinishRun(sp, run.RunID, result); err != nil {
					t.Fatal(err)
				}
				// Replayed reports must not consume another repair or create another version.
				if err := s.FinishRun(sp, run.RunID, result); err != nil {
					t.Fatal(err)
				}
				got, err := s.Task(id)
				if err != nil {
					t.Fatal(err)
				}
				if got.ReworkCount != before.ReworkCount || !reflect.DeepEqual(got.Plan.Answers, before.Plan.Answers) {
					t.Fatalf("draft %d changed rework count or stored answers: %+v", i, got)
				}
				open, err := s.Decisions("open")
				if err != nil || len(open) != 0 {
					t.Fatalf("draft %d opened decisions: %+v, %v", i, open, err)
				}
				if i == 3 && passLast {
					if got.State != "awaiting_approval" || got.Plan.Version != 2 || got.Plan.Approval.PendingAnswers != 1 {
						t.Fatalf("valid final repair should publish with the late answer pending: %+v", got)
					}
					if _, err := s.ApproveTaskByUser(id, "user", 2); err == nil {
						t.Fatal("approved a version with a pending answer")
					}
					break
				}
				report = got.LastReport
				if got.Plan.Version != 1 || len(got.Plan.Tasks) != 0 || !strings.Contains(report, draft.report) {
					t.Fatalf("draft %d changed the last version or lost the error: %+v", i, got)
				}
				if i < 3 {
					if got.State != "ready" {
						t.Fatalf("draft %d: want pending automatic repair, got %s", i, got.State)
					}
					run = nextPlanRun(t, s, sp, id)
				} else {
					if got.State != "parked" {
						t.Fatalf("want parked plan, got %s", got.State)
					}
					messages, _, err := s.MessagesPage("group:demo", 20, "")
					if err != nil {
						t.Fatal(err)
					}
					var cardHasError bool
					for _, m := range messages {
						if m.Kind == "result" && m.Body["taskId"] == id && m.Body["detail"] == report {
							cardHasError = true
						}
					}
					if !cardHasError {
						t.Fatalf("plan card missing latest validation error: %s", report)
					}
				}
			}
			if next, err := s.NextRun(sp); err != nil || next != nil {
				t.Fatalf("unexpected run after three repairs: %+v, %v", next, err)
			}
		})
	}
}
