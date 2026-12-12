package store_test

import (
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

func TestCompletedUsageAfterTwoReworks(t *testing.T) {
	t.Run("priced", func(t *testing.T) { checkReworkUsage(t, 0.25, true) })
	t.Run("partially priced", func(t *testing.T) { checkReworkUsage(t, 0, false) })
}

func checkReworkUsage(t *testing.T, firstCost float64, known bool) {
	s, c, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "Fix", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	finish := func(kind string, result store.RunResult) {
		t.Helper()
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.Kind != kind {
			t.Fatalf("want %s, got %+v, %v", kind, run, err)
		}
		c.add(4 * time.Minute)
		if err := s.FinishRun(sp, run.RunID, result); err != nil {
			t.Fatal(err)
		}
	}
	dev := store.RunResult{
		Outcome: "failed", CostUSD: firstCost,
		TokenUsage: engine.TokenUsage{InputTokens: 100, OutputTokens: 10, CachedTokens: 60, CacheWriteTokens: 20},
	}
	finish("dev", dev)
	c.add(48 * time.Hour)
	since := c.now().UnixMilli()
	dev.CostUSD = 0.25
	finish("dev", dev)
	dev.Outcome, dev.Commits = "succeeded", 1
	finish("dev", dev)
	finish("verify", store.RunResult{Outcome: "succeeded", NoRecipe: true})
	if _, err := s.TaskAction(task.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	finish("integrate", store.RunResult{Outcome: "succeeded", Merged: true})
	if err := s.RecordPMUsage("demo", 70, 10, 30, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "Pending", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}
	got, err := s.CompletedUsage("demo", since)
	if err != nil {
		t.Fatal(err)
	}
	want := store.TaskUsage{
		ID: task.ID, Runs: 5, Reworks: 2, Input: 300, Output: 30, Cached: 180,
		Seconds: 1200, Cost: firstCost + 0.50, CostKnown: known, ReworkTokens: 220,
	}
	if len(got.Tasks) != 1 || got.Tasks[0] != want || got.PMTokens != 80 || got.ProjectTokens != 300 {
		t.Fatalf("report = %+v, want task %+v", got, want)
	}
	c.add(time.Hour)
	if r, err := s.CompletedUsage("demo", c.now().UnixMilli()); err != nil || len(r.Tasks) != 0 {
		t.Fatalf("outside window: %+v, %v", r, err)
	}
}
