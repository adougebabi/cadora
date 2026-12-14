package store_test

import (
	"math"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// What a task took, run by run and in sum: the engine's own cost when it reported one, the price table
// otherwise; a model run that reported nothing is counted as unknown, not as zero; verification costs
// nothing; a parent task adds up its sub-tasks.
func TestTaskUsage(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	tasks, err := s.CreateTasks("demo", "API 模式", []store.NewTask{
		{Title: "存储和接口", Bot: "demo-dev-1"},
		{Title: "设置页", Bot: "demo-dev-1"},
	})
	if err != nil || len(tasks) != 2 || tasks[0].ParentID == "" {
		t.Fatalf("tasks: %+v %v", tasks, err)
	}
	sub, parent := tasks[0], tasks[0].ParentID
	finish := func(kind string, result store.RunResult) string {
		t.Helper()
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.TaskID != sub.ID || run.Kind != kind {
			t.Fatalf("want %s on %s, got %+v, %v", kind, sub.ID, run, err)
		}
		c.add(4 * time.Minute)
		if err := s.FinishRun(sp, run.RunID, result); err != nil {
			t.Fatal(err)
		}
		return run.RunID
	}
	// 1. Reported by the engine with its cost.
	reported := finish("dev", store.RunResult{Outcome: "failed", CostUSD: 7,
		TokenUsage: engine.TokenUsage{InputTokens: 1_000_000, OutputTokens: 10_000, CachedTokens: 900_000, CacheWriteTokens: 50_000, Model: "claude-opus-5-5", Known: true}})
	// 2. The API was unreachable: no tokens, Claude Code's own "<synthetic>" message.
	failed := finish("dev", store.RunResult{Outcome: "failed", Summary: "API Error", TokenUsage: engine.TokenUsage{Model: "<synthetic>"}})
	// 3. Tokens without a cost: priced from the table.
	priced := finish("dev", store.RunResult{Outcome: "succeeded", Commits: 1,
		TokenUsage: engine.TokenUsage{InputTokens: 100_000, OutputTokens: 1_000, CachedTokens: 80_000, Model: "claude-opus-5-5", Known: true}})
	verify := finish("verify", store.RunResult{Outcome: "succeeded", NoRecipe: true})

	runs, err := s.Runs(sub.ID)
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]int{}
	for i, r := range runs {
		byID[r.ID] = i
	}
	if u := runs[byID[reported]].Usage; u == nil || u.CostSource != "engine" || u.Cost != 7 || u.Input != 1_000_000 {
		t.Fatalf("reported run: %+v", u)
	}
	if u := runs[byID[failed]].Usage; u == nil || u.Known || u.Model != "" {
		t.Fatalf("failed run should show as unknown: %+v", u)
	}
	// opus 5.5: 20k uncached × $4 + 80k cached × $0.20 + 1k out × $20, per million.
	want := (20_000*4.0 + 80_000*0.20 + 1_000*20.0) / 1e6
	if u := runs[byID[priced]].Usage; u == nil || u.CostSource != "price" || math.Abs(u.Cost-want) > 1e-9 {
		t.Fatalf("priced run: %+v, want cost %v", u, want)
	}
	if u := runs[byID[verify]].Usage; u != nil {
		t.Fatalf("verification starts no model: %+v", u)
	}

	got, err := s.TaskUsage(sub.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Runs != 3 || got.UnknownRuns != 1 || got.Input != 1_100_000 || got.Cached != 980_000 || !got.Estimated || math.Abs(got.Cost-(7+want)) > 1e-9 {
		t.Fatalf("task usage: %+v", got)
	}
	whole, err := s.TaskUsage(parent)
	if err != nil {
		t.Fatal(err)
	}
	if whole.Subtasks != 2 || whole.Runs != 3 || whole.Cost != got.Cost {
		t.Fatalf("parent usage: %+v", whole)
	}
}

// Historical runs have tokens but no recorded cost. The detail endpoint must
// price them on every read without changing the underlying ledger.
func TestTaskUsageCompletedAstra(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "Historical usage", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	finish := func(kind string, result store.RunResult) {
		t.Helper()
		run, err := s.NextRun(sp)
		if err != nil || run == nil || run.TaskID != task.ID || run.Kind != kind {
			t.Fatalf("want %s, got %+v, %v", kind, run, err)
		}
		if err := s.FinishRun(sp, run.RunID, result); err != nil {
			t.Fatal(err)
		}
	}
	usage := engine.TokenUsage{Model: "gpt-6.3-astra", Known: true, InputTokens: 100_000, OutputTokens: 1_000}
	finish("dev", store.RunResult{Outcome: "failed", TokenUsage: usage}) // no cache count
	usage.CachedTokens = 80_000
	finish("dev", store.RunResult{Outcome: "succeeded", Commits: 1, TokenUsage: usage})
	finish("verify", store.RunResult{Outcome: "succeeded", NoRecipe: true})
	if _, err := s.TaskAction(task.ID, "merge"); err != nil {
		t.Fatal(err)
	}
	finish("integrate", store.RunResult{Outcome: "succeeded", Merged: true})

	for i := 0; i < 2; i++ {
		got, err := s.TaskUsage(task.ID)
		if err != nil {
			t.Fatal(err)
		}
		// 100k + 20k uncached, 80k cached, 2k output at $8/$0.40/$40 per million.
		if got.Runs != 2 || got.UnknownRuns != 0 || got.Unpriced != 0 || !got.Estimated ||
			got.Cached != 80_000 || math.Abs(got.Cost-1.072) > 1e-9 {
			t.Fatalf("read %d: %+v", i+1, got)
		}
	}
	report, err := s.CompletedUsage("demo", 0)
	if err != nil || len(report.Tasks) != 1 || report.Tasks[0].ID != task.ID || report.Tasks[0].Cost != 0 {
		t.Fatalf("expected completed task with unchanged ledger: %+v, %v", report, err)
	}
}

func TestCodexLedgerDetail(t *testing.T) {
	for _, tc := range []struct {
		name, model string
		cost        float64
		estimated   bool
		source      string
	}{
		{"unknown", "codex-unknown", 0, false, ""},
		{"priced", "gpt-6.3-astra", 0, false, "price"},
		{"worker estimate", "gpt-6.3-astra", 8, true, "price"},
		{"direct", "gpt-6.3-astra", 7, false, "engine"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _, sp, _ := spaceSetup(t)
			if err := s.AssignSpace("demo", sp); err != nil {
				t.Fatal(err)
			}
			tasks, err := s.CreateTasks("demo", "", []store.NewTask{{Title: "Codex", Bot: "demo-dev-1"}})
			if err != nil {
				t.Fatal(err)
			}
			run, err := s.NextRun(sp)
			if err != nil || run == nil {
				t.Fatalf("run %v %v", run, err)
			}
			tokens := engine.TokenUsage{Model: tc.model, InputTokens: 1000000, Known: true, CostEstimated: tc.estimated}
			if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "failed", TokenUsage: tokens, CostUSD: tc.cost}); err != nil {
				t.Fatal(err)
			}
			runs, err := s.Runs(tasks[0].ID)
			if err != nil {
				t.Fatal(err)
			}
			for _, r := range runs {
				if r.ID == run.RunID {
					if u := r.Usage; u == nil || u.Model != tc.model || u.CostSource != tc.source || (tc.source == "price" && u.Cost != 8) || (tc.source != "price" && u.Cost != tc.cost) {
						t.Fatalf("usage %+v", u)
					}
					return
				}
			}
			t.Fatal("missing run")
		})
	}
}
