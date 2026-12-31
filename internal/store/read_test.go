package store_test

// cadora: T-905 C1
// cadora: T-905 C2

import (
	"encoding/json"
	"fmt"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func TestTaskDetailInterleavedPlanRounds(t *testing.T) {
	s, sp := planRewriteSetup(t)
	a1, b1, a2 := samplePlan(), samplePlan(), samplePlan()
	a1.Approach = "收藏按消息编号存储"
	b1.Approach = "归档按时间分页"
	a2.Approach = "收藏按用户和消息编号去重"

	a, _ := deliverPlan(t, s, sp, "收藏", a1)
	b, _ := deliverPlan(t, s, sp, "归档", b1)
	const feedback = "按用户去重"
	if _, err := s.RevisePlan(a, feedback); err != nil {
		t.Fatal(err)
	}
	run := nextPlanRun(t, s, sp, a)
	a2.AnswerOutcomes = []model.PlanAnswerOutcome{outcome(rewriteAnswerID(t, run.Brief, feedback), a2.Approach)}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: a2}); err != nil {
		t.Fatal(err)
	}

	check := func(id string, want ...string) {
		t.Helper()
		task, err := s.Task(id)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(task)
		if err != nil {
			t.Fatal(err)
		}
		var detail struct {
			PlanRounds []model.PlanVersion `json:"planRounds"`
			Plan       *model.PlanVersion  `json:"plan"`
		}
		if err := json.Unmarshal(raw, &detail); err != nil {
			t.Fatal(err)
		}
		if detail.Plan == nil {
			t.Fatalf("%s: missing current plan", id)
		}
		if len(detail.Plan.History) != len(want)-1 || len(detail.PlanRounds) != len(want) {
			t.Fatalf("%s: got %d rounds and %d earlier versions, want %d and %d", id,
				len(detail.PlanRounds), len(detail.Plan.History), len(want), len(want)-1)
		}
		versions := append(detail.Plan.History, *detail.Plan)
		for i, approach := range want {
			for _, v := range []model.PlanVersion{detail.PlanRounds[i], versions[i]} {
				if v.Version != i+1 || v.Plan.Approach != approach {
					t.Errorf("%s: got v%d %q, want v%d %q", id, v.Version, v.Plan.Approach, i+1, approach)
				}
			}
		}
	}
	for range 3 {
		check(a, a1.Approach, a2.Approach)
		check(b, b1.Approach)
	}
}

func TestTaskDetailPlanRounds(t *testing.T) {
	for _, tc := range []struct {
		name   string
		rounds int
	}{
		{"empty", 0},
		{"single", 1},
		{"four_in_generation_order", 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, sp := planRewriteSetup(t)
			task, err := s.CreatePlanTask("demo", store.NewPlan{Title: "收藏方案", Brief: "增加消息收藏"})
			if err != nil {
				t.Fatal(err)
			}
			var outcomes []model.PlanAnswerOutcome
			for round := 1; round <= tc.rounds; round++ {
				feedback := fmt.Sprintf("补充第 %d 轮的方案正文", round)
				if round > 1 {
					if _, err := s.RevisePlan(task.ID, feedback); err != nil {
						t.Fatal(err)
					}
				}
				run := nextPlanRun(t, s, sp, task.ID)
				plan := samplePlan()
				plan.Approach = fmt.Sprintf("第 %d 轮收藏方案正文", round)
				if round > 1 {
					adopted := true
					outcomes = append(outcomes, model.PlanAnswerOutcome{
						AnswerID: rewriteAnswerID(t, run.Brief, feedback),
						Adopted:  &adopted,
						Applied:  plan.Approach,
					})
					plan.AnswerOutcomes = outcomes
				}
				if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Plan: plan}); err != nil {
					t.Fatal(err)
				}
			}

			task, err = s.Task(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			// Use the detail's JSON shape so missing or null lists fail the same way.
			body, err := json.Marshal(task)
			if err != nil {
				t.Fatal(err)
			}
			var detail struct {
				PlanRounds []model.PlanVersion `json:"planRounds"`
			}
			if err := json.Unmarshal(body, &detail); err != nil {
				t.Fatal(err)
			}
			if detail.PlanRounds == nil {
				t.Fatal("task detail must contain a planRounds array")
			}
			if len(detail.PlanRounds) != tc.rounds {
				t.Fatalf("got %d rounds, want %d", len(detail.PlanRounds), tc.rounds)
			}
			for i, v := range detail.PlanRounds {
				want := fmt.Sprintf("第 %d 轮收藏方案正文", i+1)
				if v.Version != i+1 || v.Plan.Approach != want {
					t.Errorf("round %d has version %d and approach %q, want version %d and approach %q", i+1, v.Version, v.Plan.Approach, i+1, want)
				}
			}
		})
	}
}
