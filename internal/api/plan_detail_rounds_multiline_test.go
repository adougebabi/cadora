package api_test

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"cadora/internal/brand"
	"cadora/internal/model"
	"cadora/internal/store"
)

// cadora: T-924 C1
func TestPlanDetailRoundsMultilineWhitespacePreserved(t *testing.T) {
	c := setup(t)
	approach := "  首行保留前导空格  \n第二行包含内容\n  第三行保留尾随空格  \n" + strings.Repeat("长文本段落：保持每个字符原样返回。", 70)
	note := "  补充说明首行前有空格\n补充说明第二行后有空格  \n\n  补充说明第四行前有空格  \n"
	first := &model.TechPlan{
		Summary: "逐字节回归", Approach: approach,
		Questions: []model.PlanQuestion{{Question: "确认文本？", Options: []model.PlanOption{{Label: "确认"}}}},
		Tasks:     []model.PlanTask{{Title: "文本校验", Brief: "校验正文", Size: "small", Criteria: []string{"文本原样返回"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对文本原样返回"}}}},
	}

	// The seeded project has a plan bot; locate a space with an available plan run by using its API fixture.
	// A small local space is joined and assigned so this test controls the run deterministically.
	if _, err := c.store.CreateProject("rounds-test", "Rounds test", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	invite, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	spaceID, _, err := c.store.JoinSpace(invite, "plan-detail-rounds", 1, []string{"linux"}, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.AssignSpace("rounds-test", spaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.AddBoundBot("rounds-test", "plan", "方案测试", spaceID, "claude"); err != nil {
		t.Fatal(err)
	}
	planTask, err := c.store.CreatePlanTask("rounds-test", store.NewPlan{Title: "文本往返", Brief: "多行文本保真验证"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := c.store.NextRun(spaceID)
	if err != nil || run == nil || run.TaskID != planTask.ID {
		t.Fatalf("initial plan run = %+v, %v", run, err)
	}
	if err := c.store.FinishRun(spaceID, run.RunID, store.RunResult{Outcome: "succeeded", Plan: first}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.RevisePlanWithAnswers(planTask.ID, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "确认"}}); err != nil {
		t.Fatal(err)
	}
	run, err = c.store.NextRun(spaceID)
	if err != nil || run == nil || run.TaskID != planTask.ID {
		t.Fatalf("revision plan run = %+v, %v", run, err)
	}
	answerMatch := regexp.MustCompile(`回答 (\d+)（`).FindStringSubmatch(run.Brief)
	if answerMatch == nil {
		t.Fatalf("revision brief lacks saved answer ID: %s", run.Brief)
	}
	answerID, err := strconv.ParseInt(answerMatch[1], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	second := &model.TechPlan{
		Summary: "逐字节回归", Approach: approach,
		Tasks:          []model.PlanTask{{Title: "文本校验", Brief: "校验正文", Size: "small", Criteria: []string{"文本原样返回"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对文本原样返回"}}}},
		AnswerOutcomes: []model.PlanAnswerOutcome{{AnswerID: answerID, AnsweredQuestions: []string{"v1:q1"}, Adopted: boolPtr(true), Applied: note}},
	}
	if err := c.store.FinishRun(spaceID, run.RunID, store.RunResult{Outcome: "succeeded", Plan: second}); err != nil {
		t.Fatal(err)
	}

	session, err := c.store.Login("me", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest(http.MethodGet, c.base+"/api/v1/tasks/"+planTask.ID, nil)
	req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
	res, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("detail status = %d", res.StatusCode)
	}
	var detail struct {
		Plan struct {
			History []struct {
				Plan struct{ Approach string } `json:"plan"`
			} `json:"history"`
			Plan struct {
				Approach       string `json:"approach"`
				AnswerOutcomes []struct {
					Applied string `json:"applied"`
				} `json:"answer_outcomes"`
			} `json:"plan"`
		} `json:"plan"`
	}
	if err := json.NewDecoder(res.Body).Decode(&detail); err != nil {
		t.Fatal(err)
	}
	if len(detail.Plan.History) != 1 || detail.Plan.History[0].Plan.Approach != approach {
		t.Fatalf("earlier round approach mismatch: %+v", detail.Plan.History)
	}
	if detail.Plan.Plan.Approach != approach {
		t.Fatalf("current round approach mismatch: got %q", detail.Plan.Plan.Approach)
	}
	if len(detail.Plan.Plan.AnswerOutcomes) != 1 || detail.Plan.Plan.AnswerOutcomes[0].Applied != note {
		t.Fatalf("multiline note mismatch: %+v", detail.Plan.Plan.AnswerOutcomes)
	}
}

func boolPtr(v bool) *bool { return &v }
