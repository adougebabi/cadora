package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

func TestDailyBudgetPausesAgentWorkUntilTomorrow(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SaveSettings("demo", json.RawMessage(`{"dailyBudget":1}`))
	a, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	dev, _ := s.NextRun(sp)
	s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, CostUSD: 1.25})
	sp1, _ := s.SpendToday("demo")
	if sp1.Cost != 1.25 || sp1.Runs != 1 || sp1.Budget != 1 {
		t.Fatalf("spend = %+v", sp1)
	}
	b, _ := s.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1"})
	next, _ := s.NextRun(sp)
	if next == nil || next.Kind != "verify" || next.TaskID != a.ID {
		t.Fatalf("verification continues over budget, new dev work waits: %+v", next)
	}
	s.FinishRun(sp, next.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true})
	if more, _ := s.NextRun(sp); more != nil {
		t.Fatalf("no new dev run over budget: %+v", more)
	}
	items, _ := s.Inbox()
	found := false
	for _, it := range items {
		found = found || it.Kind == "budget"
	}
	if !found {
		t.Fatal("the inbox should say the budget is used up")
	}
	if bot, _ := s.Bot("demo-dev-1"); bot.CostToday != 1.25 {
		t.Fatalf("cost today = %v", bot.CostToday)
	}
	c.add(24 * time.Hour)
	s.Sweep()
	if bot, _ := s.Bot("demo-dev-1"); bot.CostToday != 0 {
		t.Fatalf("cost today should reset: %v", bot.CostToday)
	}
	if next, _ := s.NextRun(sp); next == nil || next.TaskID != b.ID {
		t.Fatalf("a new day resumes dev work: %+v", next)
	}
}

func TestTaskRunCapBecomesDecision(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	s.SaveSettings("demo", json.RawMessage(`{"taskMaxRuns":2,"reworkCap":10}`))
	task, _ := s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1"})
	for i := 0; i < 2; i++ {
		dev, _ := s.NextRun(sp)
		if dev == nil {
			t.Fatalf("run %d should start", i+1)
		}
		c.add(10 * time.Minute) // real work that failed, not an engine failing at once (see TestEngineThatKeepsFailingIsPaused)
		s.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "failed", Summary: "broke"})
	}
	if next, _ := s.NextRun(sp); next != nil {
		t.Fatalf("the third run must wait for the person: %+v", next)
	}
	got, _ := s.Task(task.ID)
	ds, _ := s.Decisions("open")
	if got.State != "parked" || len(ds) != 1 || ds[0].Kind != "task_budget" {
		t.Fatalf("task = %s, decisions = %+v", got.State, ds)
	}
	if _, err := s.Decide(ds[0].ID, "more"); err != nil {
		t.Fatal(err)
	}
	if next, _ := s.NextRun(sp); next == nil || next.TaskID != task.ID {
		t.Fatalf("more runs allowed after the decision: %+v", next)
	}
}

func TestFallbackWhenWindowNearlyUsed(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	fb := "script"
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Fallback: &fb}); err != nil {
		t.Fatal(err)
	}
	bad := "gpt"
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Fallback: &bad}); err == nil {
		t.Fatal("unknown fallback engine must be refused")
	}
	s.SaveSettings("demo", json.RawMessage(`{"humanWipCap":9}`))
	s.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1", Pool: true})
	first, _ := s.NextRun(sp)
	if first.Engine.Key != "claude" {
		t.Fatalf("first run uses the main engine: %+v", first.Engine)
	}
	s.RunEvents(sp, first.RunID, []store.RunEvent{{Kind: "usage", CostUSD: 0.1, Utilization: 0.97}})
	s.FinishRun(sp, first.RunID, store.RunResult{Outcome: "failed", Summary: "x"})
	spaces, _ := s.Spaces()
	for _, e := range spaces[0].Engines {
		if e.Name == "Claude Code" && e.Utilization != 0.97 {
			t.Fatalf("utilization = %v", e.Utilization)
		}
	}
	next, _ := s.NextRun(sp)
	if next == nil || next.Engine.Key != "script" {
		t.Fatalf("a nearly used window switches to the fallback: %+v", next)
	}
	msgs, _ := s.Messages("group:demo")
	if !strings.Contains(msgs[len(msgs)-1].Body["text"].(string), "备用引擎") {
		t.Fatalf("the switch should be visible: %v", msgs[len(msgs)-1].Body)
	}
}
