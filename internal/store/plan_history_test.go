package store_test

// cadora: T-892 C1

import (
	"encoding/json"
	"fmt"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// The task detail returns every round the plan bot wrote, not only the latest: its questions, how it handled the
// replies to the version before, and the plan text of that round.
func TestPlanDetailReturnsEveryRound(t *testing.T) {
	s, sp := planRewriteSetup(t)
	ask := func(round int) *model.TechPlan {
		p := samplePlan()
		p.Approach = fmt.Sprintf("第 %d 轮正文", round)
		p.Questions = []model.PlanQuestion{{Question: fmt.Sprintf("第 %d 轮的疑问？", round), Options: []model.PlanOption{{Label: "可以"}}}}
		return p
	}
	id, _ := deliverPlan(t, s, sp, "分轮", ask(1))
	var outcomes []model.PlanAnswerOutcome
	for round := 2; round <= 3; round++ {
		reply := fmt.Sprintf("第 %d 轮的答复", round-1)
		if _, err := s.RevisePlanWithAnswers(id, round-1, "", []store.PlanCardAnswer{{Question: 1, Text: reply}}); err != nil {
			t.Fatal(err)
		}
		run := nextPlanRun(t, s, sp, id)
		outcomes = append(outcomes, outcome(rewriteAnswerID(t, run.Brief, reply), fmt.Sprintf("第 %d 轮补充说明", round), fmt.Sprintf("v%d:q1", round-1)))
		plan := ask(round)
		plan.AnswerOutcomes = append([]model.PlanAnswerOutcome{}, outcomes...)
		if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: plan}); err != nil {
			t.Fatal(err)
		}
	}

	task, err := s.Task(id)
	if err != nil {
		t.Fatal(err)
	}
	// Read as the web app does, so the test also runs (and fails) on code without the field.
	raw, err := json.Marshal(task)
	if err != nil {
		t.Fatal(err)
	}
	type version struct {
		Version int
		Created int64
		Plan    struct {
			Approach       string
			Questions      []struct{ Question string }
			AnswerOutcomes []struct{ Applied string } `json:"answer_outcomes"`
		}
	}
	var detail struct {
		Plan struct {
			version
			History []version
		}
	}
	if err := json.Unmarshal(raw, &detail); err != nil {
		t.Fatal(err)
	}
	if len(detail.Plan.History) != 2 {
		t.Fatalf("got %d earlier rounds, want 2 (v1 and v2)", len(detail.Plan.History))
	}
	for i, v := range append(detail.Plan.History, detail.Plan.version) {
		round := i + 1
		if v.Version != round || v.Created == 0 || v.Plan.Approach != fmt.Sprintf("第 %d 轮正文", round) {
			t.Errorf("round %d: got version %d, created %d, approach %q", round, v.Version, v.Created, v.Plan.Approach)
		}
		if len(v.Plan.Questions) != 1 || v.Plan.Questions[0].Question != fmt.Sprintf("第 %d 轮的疑问？", round) {
			t.Errorf("round %d questions: %+v", round, v.Plan.Questions)
		}
		if n := len(v.Plan.AnswerOutcomes); n != i || n > 0 && v.Plan.AnswerOutcomes[n-1].Applied != fmt.Sprintf("第 %d 轮补充说明", round) {
			t.Errorf("round %d notes: %+v", round, v.Plan.AnswerOutcomes)
		}
	}
}
